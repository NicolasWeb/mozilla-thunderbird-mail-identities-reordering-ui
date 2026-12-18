/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

var { Gloda } = ChromeUtils.importESModule(
  "resource:///modules/gloda/Gloda.sys.mjs"
);

var gIdentityListBox; // the root <richlistbox> node
var gAddButton;
var gEditButton;
var gSetDefaultButton;
var gDeleteButton;
var gMoveButtons; // [top, up, down, bottom]

var gAccount = null; // the account we are showing the identities for

window.addEventListener("DOMContentLoaded", onLoad);

document.addEventListener("dialogaccept", onOk);
document.addEventListener("dialogcancel", onOk);

function onLoad() {
  gIdentityListBox = document.getElementById("identitiesList");
  gAddButton = document.getElementById("cmd_add");
  gEditButton = document.getElementById("cmd_edit");
  gSetDefaultButton = document.getElementById("cmd_default");
  gDeleteButton = document.getElementById("cmd_delete");
  gMoveButtons = [
    document.getElementById("cmd_moveTop"),
    document.getElementById("cmd_moveUp"),
    document.getElementById("cmd_moveDown"),
    document.getElementById("cmd_moveBottom"),
  ];
  initIdentityListDragDrop();

  // extract the account
  gAccount = window.arguments[0].account;

  var accountName = window.arguments[0].accountName;
  document.title = document
    .getElementById("bundle_prefs")
    .getFormattedString("identity-list-title", [accountName]);

  refreshIdentityList(0);
}

/**
 * Rebuilds the listbox holding the list of identities.
 *
 * @param {number} aSelectIndex - Attempt to select the identity with this index.
 */
function refreshIdentityList(aSelectIndex) {
  // Remove all children.
  while (gIdentityListBox.hasChildNodes()) {
    gIdentityListBox.lastChild.remove();
  }

  // Build the list from the identities array.
  for (const identity of gAccount.identities) {
    if (identity.valid) {
      const label = document.createXULElement("label");
      label.setAttribute("value", identity.identityName);

      const listitem = document.createXULElement("richlistitem");
      listitem.appendChild(label);
      listitem.setAttribute("key", identity.key);
      gIdentityListBox.appendChild(listitem);
    }
  }

  // Ensure one identity is always selected.
  if (!aSelectIndex || aSelectIndex < 0) {
    aSelectIndex = 0;
  } else if (aSelectIndex >= gIdentityListBox.itemCount) {
    aSelectIndex = gIdentityListBox.itemCount - 1;
  }

  // This also fires the onselect event, which in turn calls updateButtons().
  gIdentityListBox.selectedIndex = aSelectIndex;
}

/**
 * Opens the identity editor dialog.
 *
 * @param {nsIMsgIdentity} identity - The identity (if any) to load in the dialog.
 */
function openIdentityEditor(identity) {
  const args = { identity, account: gAccount, result: false };

  const indexToSelect = identity
    ? gIdentityListBox.selectedIndex
    : gIdentityListBox.itemCount;

  parent.gSubDialog.open(
    "chrome://messenger/content/am-identity-edit.xhtml",
    { closingCallback: onCloseIdentity },
    args
  );

  function onCloseIdentity() {
    if (args.result) {
      refreshIdentityList(indexToSelect);
    }
  }
}

function getSelectedIdentity() {
  if (gIdentityListBox.selectedItems.length != 1) {
    return null;
  }

  const identityKey = gIdentityListBox.selectedItems[0].getAttribute("key");
  return (
    gAccount.identities.find(id => id.valid && id.key == identityKey) || null
  );
}

function onEdit() {
  var id = getSelectedIdentity();
  openIdentityEditor(id);
}

/**
 * Enable/disable buttons depending on number of identities and current selection.
 */
function updateButtons() {
  // In this listbox there should always be one item selected.
  if (
    gIdentityListBox.selectedItems.length != 1 ||
    gIdentityListBox.itemCount == 0
  ) {
    // But in case this is not met (e.g. there is no identity for some reason,
    // or the list is being rebuilt), disable all buttons.
    gEditButton.toggleAttribute("disabled", true);
    gDeleteButton.toggleAttribute("disabled", true);
    gSetDefaultButton.toggleAttribute("disabled", true);
    for (const command of gMoveButtons) {
      command.toggleAttribute("disabled", true);
    }
    return;
  }

  gEditButton.toggleAttribute("disabled", false);
  gDeleteButton.toggleAttribute("disabled", gIdentityListBox.itemCount <= 1);
  gSetDefaultButton.toggleAttribute(
    "disabled",
    gIdentityListBox.selectedIndex == 0
  );
  const selectedIndex = gIdentityListBox.selectedIndex;
  const canMove = gIdentityListBox.itemCount > 1 && !gDragInProgress;
  gMoveButtons[0].toggleAttribute(
    "disabled",
    !canMove || selectedIndex <= 0
  );
  gMoveButtons[1].toggleAttribute(
    "disabled",
    !canMove || selectedIndex <= 0
  );
  gMoveButtons[2].toggleAttribute(
    "disabled",
    !canMove || selectedIndex >= gIdentityListBox.itemCount - 1
  );
  gMoveButtons[3].toggleAttribute(
    "disabled",
    !canMove || selectedIndex >= gIdentityListBox.itemCount - 1
  );
  // The Add command is always enabled.
}

function onSetDefault() {
  const identity = getSelectedIdentity();
  if (!identity) {
    return;
  }

  // If the first identity is selected, there is nothing to do.
  if (gIdentityListBox.selectedIndex == 0) {
    return;
  }

  gAccount.defaultIdentity = identity;
  // Rebuilt the identity list and select the moved identity again.
  refreshIdentityList(0);
  // Update gloda's myContact with the new default identity.
  Gloda._initMyIdentities();
}

/**
 * When true (default behaviour, decision S2 of 2026-12-18), the default
 * identity is pinned in first position: reorder operations only permute the
 * other identities among themselves, and "Move to Top" places an identity
 * just after the default one, which never changes the default implicitly.
 * When false (kept as a future option), moving an identity to the very top
 * makes it the default identity of the account, mirroring the engine
 * convention "the first identity is used by default".
 */
var IDENTITY_DEFAULT_PINNED = true;

/**
 * @returns {string[]} the identity keys of the listbox, in visual order.
 */
function identityKeysInOrder() {
  return [...gIdentityListBox.children].map(item => item.getAttribute("key"));
}

/**
 * Persists a new identity order for gAccount.
 *
 * Uses nsIMsgAccount.reorderIdentities when the engine provides it. On an
 * overlay-only install (no rebuilt engine), falls back to removing and
 * re-adding every identity in the wanted order: addIdentity appends the key
 * to the mail.account.<key>.identities preference, so the round-trip leaves
 * the same stored order the engine method would have written.
 *
 * @param {string[]} keys - every identity key of the account, wanted order.
 * @returns {boolean} true when gAccount now reports the wanted order.
 */
function persistIdentityOrder(keys) {
  if (typeof gAccount.reorderIdentities == "function") {
    gAccount.reorderIdentities(keys.join(","));
    return true;
  }
  const byKey = new Map();
  for (const identity of gAccount.identities) {
    byKey.set(identity.key, identity);
  }
  const ordered = keys.map(key => byKey.get(key));
  if (ordered.some(identity => !identity)) {
    return false;
  }
  try {
    for (const identity of ordered) {
      gAccount.removeIdentity(identity);
    }
    for (const identity of ordered) {
      gAccount.addIdentity(identity);
    }
  } catch (ex) {
    Cu.reportError(ex);
    return false;
  }
  Services.obs.notifyObservers(gAccount, "account-identities-reordered");
  return true;
}

/**
 * Moves the selected identity according to the given motion and persists
 * the new order through the engine (nsIMsgAccount.reorderIdentities).
 *
 * @param {"top"|"up"|"down"|"bottom"} motion - wanted motion.
 */
function onMoveTo(motion) {
  const keys = identityKeysInOrder();
  const index = gIdentityListBox.selectedIndex;
  if (index < 0 || keys.length < 2) {
    return;
  }

  let target;
  const lowestMovable = IDENTITY_DEFAULT_PINNED ? 1 : 0;
  switch (motion) {
    case "top":
      target = lowestMovable;
      break;
    case "up":
      target = index - 1;
      break;
    case "down":
      target = index + 1;
      break;
    case "bottom":
      target = keys.length - 1;
      break;
    default:
      return;
  }
  if (target < lowestMovable || index < lowestMovable) {
    return;
  }
  target = Math.max(lowestMovable, Math.min(target, keys.length - 1));
  if (target == index) {
    return;
  }

  const [moved] = keys.splice(index, 1);
  keys.splice(target, 0, moved);
  if (!persistIdentityOrder(keys)) {
    return;
  }

  // Keep the selection on the moved identity. Without pinning, the default
  // identity has changed if the moved key reached position 0: gloda must know.
  if (!IDENTITY_DEFAULT_PINNED && target == 0) {
    Gloda._initMyIdentities();
  }
  refreshIdentityList(target);
}

var gDragInProgress = false;

/**
 * Enables drag-and-drop reordering of the identities list. The dropped
 * position is clamped so the default identity stays pinned first (see
 * IDENTITY_DEFAULT_PINNED). The new order is persisted on drop.
 */
function initIdentityListDragDrop() {
  let draggedIndex = -1;

  gIdentityListBox.setAttribute("dragging", "true");

  gIdentityListBox.addEventListener("dragstart", event => {
    const item = event.target.closest("richlistitem");
    if (!item || item.parentElement != gIdentityListBox) {
      event.preventDefault();
      return;
    }
    draggedIndex = gIdentityListBox.getIndexOfItem(item);
    if (IDENTITY_DEFAULT_PINNED && draggedIndex == 0) {
      // Never drag the pinned default identity.
      event.preventDefault();
      return;
    }
    gDragInProgress = true;
    event.dataTransfer.effectAllowed = "move";
    // Firefox requires at least one flavor to start a drag session.
    event.dataTransfer.setData(
      "text/x-identity-key",
      item.getAttribute("key")
    );
    gIdentityListBox.setAttribute("dragactive", "true");
  });

  gIdentityListBox.addEventListener("dragover", event => {
    if (draggedIndex < 0) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const index = dropIndexFromEvent(event);
    if (index >= 0) {
      showDropIndicator(index, dropBelow(event, index));
    } else {
      hideDropIndicator();
    }
  });

  gIdentityListBox.addEventListener("drop", event => {
    if (draggedIndex < 0) {
      return;
    }
    event.preventDefault();
    const keys = identityKeysInOrder();
    const index = dropIndexFromEvent(event);
    // Visual insertion slot: row index, plus one when dropping below it.
    let slot = index < 0 ? keys.length : index + dropBelow(event, index);
    // Index in the array after removing the dragged item.
    let target = slot - (slot > draggedIndex ? 1 : 0);
    const lowestMovable = IDENTITY_DEFAULT_PINNED ? 1 : 0;
    target = Math.max(lowestMovable, Math.min(target, keys.length - 1));
    if (target != draggedIndex) {
      const [moved] = keys.splice(draggedIndex, 1);
      keys.splice(target, 0, moved);
      if (!persistIdentityOrder(keys)) {
        finishDrag();
        return;
      }
      if (!IDENTITY_DEFAULT_PINNED && target == 0) {
        Gloda._initMyIdentities();
      }
      refreshIdentityList(target);
    }
    finishDrag();
  });

  gIdentityListBox.addEventListener("dragend", finishDrag);

  function finishDrag() {
    draggedIndex = -1;
    gDragInProgress = false;
    gIdentityListBox.removeAttribute("dragactive");
    hideDropIndicator();
  }

  /**
   * @returns {number} the row index under the pointer, -1 if none.
   */
  function dropIndexFromEvent(event) {
    const element = gIdentityListBox.ownerDocument.elementFromPoint(
      event.clientX,
      event.clientY
    );
    const item = element && element.closest("richlistitem");
    if (!item || item.parentElement != gIdentityListBox) {
      return -1;
    }
    return gIdentityListBox.getIndexOfItem(item);
  }

  /**
   * @returns {number} 0 when dropping above the given row, 1 when below it.
   */
  function dropBelow(event, index) {
    const item = gIdentityListBox.getItemAt(index);
    const rect = item.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? 0 : 1;
  }

  function showDropIndicator(index, aboveOrBelow) {
    hideDropIndicator();
    const item = gIdentityListBox.getItemAt(index);
    item.classList.add(aboveOrBelow == 0 ? "drop-before" : "drop-after");
  }

  function hideDropIndicator() {
    for (const item of gIdentityListBox.querySelectorAll(
      ".drop-before, .drop-after"
    )) {
      item.classList.remove("drop-before", "drop-after");
    }
  }
}

function onDelete() {
  if (gIdentityListBox.itemCount <= 1) {
    // don't support deleting the last identity
    return;
  }

  // get delete confirmation
  const selectedIdentity = getSelectedIdentity();

  const prefsBundle = document.getElementById("bundle_prefs");
  const confirmTitle = prefsBundle.getFormattedString(
    "identity-delete-confirm-title",
    [window.arguments[0].accountName]
  );
  const confirmText = prefsBundle.getFormattedString(
    "identity-delete-confirm",
    [selectedIdentity.identityName]
  );
  const confirmButton = prefsBundle.getString("identity-delete-confirm-button");

  if (
    Services.prompt.confirmEx(
      window,
      confirmTitle,
      confirmText,
      Services.prompt.BUTTON_POS_0 * Services.prompt.BUTTON_TITLE_IS_STRING +
        Services.prompt.BUTTON_POS_1 * Services.prompt.BUTTON_TITLE_CANCEL,
      confirmButton,
      null,
      null,
      null,
      {}
    )
  ) {
    return;
  }

  const selectedItemIndex = gIdentityListBox.selectedIndex;

  gAccount.removeIdentity(selectedIdentity);

  refreshIdentityList(selectedItemIndex);
}

function onOk() {
  window.arguments[0].result = true;
}
