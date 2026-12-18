/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Tests for reordering the identities of an account from the "Manage
 * Identities" dialog: the move buttons and the keyboard shortcuts move
 * identities and persist the order, while the default identity stays pinned
 * in first position (order model S2).
 */

"use strict";

var { click_account_tree_row, get_account_tree_row, open_advanced_settings } =
  ChromeUtils.importESModule(
    "resource://testing-common/mail/AccountManagerHelpers.sys.mjs"
  );

var gPopAccount;

add_setup(async function () {
  gPopAccount = MailServices.accounts.createAccount();
  gPopAccount.incomingServer = MailServices.accounts.createIncomingServer(
    "tester",
    "identorder.invalid",
    "pop3"
  );

  for (const suffix of ["one", "two", "three"]) {
    const identity = MailServices.accounts.createIdentity();
    identity.email = `ident${suffix}@identorder.invalid`;
    gPopAccount.addIdentity(identity);
  }

  registerCleanupFunction(function () {
    MailServices.accounts.removeAccount(gPopAccount);
  });
});

/**
 * Opens the "Manage Identities" sub-dialog for the test account.
 *
 * @param {object} tab - The account manager tab.
 * @returns {Promise<Window>} the loaded identities dialog window.
 */
async function openIdentitiesDialog(tab) {
  const accountRow = get_account_tree_row(gPopAccount.key, null, tab);
  await click_account_tree_row(tab, accountRow);
  const iframe =
    tab.browser.contentWindow.document.getElementById("contentFrame");
  const win = iframe.contentWindow;
  const manageButton = win.document.getElementById(
    "identity.manageIdentitiesbutton"
  );
  const dialogLoaded = promiseLoadSubDialog(
    "chrome://messenger/content/am-identities-list.xhtml"
  );
  EventUtils.synthesizeMouseAtCenter(manageButton, {}, win);
  return dialogLoaded;
}

/**
 * @param {Window} win - The identities dialog window.
 * @returns {string[]} the identity keys currently shown, in list order.
 */
function listedKeys(win) {
  const list = win.document.getElementById("identitiesList");
  return [...list.children].map(item => item.getAttribute("key"));
}

/**
 * Closes a sub-dialog window.
 *
 * @param {Window} win - The dialog window to close.
 * @returns {Promise} resolved when the dialog is closing.
 */
function dialogClosed(win) {
  const dialogElement = win.document.querySelector("dialog");
  const closing = BrowserTestUtils.waitForEvent(dialogElement, "dialogclosing");
  dialogElement.acceptDialog();
  return closing;
}

add_task(async function test_move_buttons_reorder_and_persist() {
  await open_advanced_settings(async function (tab) {
    const win = await openIdentitiesDialog(tab);
    const doc = win.document;
    const list = doc.getElementById("identitiesList");

    const startKeys = gPopAccount.identities.map(i => i.key);
    Assert.deepEqual(
      listedKeys(win),
      startKeys,
      "the dialog lists identities in account order"
    );

    for (const id of [
      "cmd_moveTop",
      "cmd_moveUp",
      "cmd_moveDown",
      "cmd_moveBottom",
    ]) {
      Assert.ok(doc.getElementById(id), id + " exists");
    }

    // Select the last identity and move it up: it lands on the second slot,
    // just after the pinned default.
    list.selectedIndex = 2;
    EventUtils.synthesizeMouseAtCenter(
      doc.getElementById("moveUpButton"),
      {},
      win
    );
    const movedUp = [startKeys[0], startKeys[2], startKeys[1]];
    Assert.deepEqual(
      listedKeys(win),
      movedUp,
      "Move Up moves the selected identity up by one"
    );
    Assert.equal(
      gPopAccount.identities.map(i => i.key).join(),
      movedUp.join(),
      "the account order was persisted through the engine"
    );
    Assert.equal(
      gPopAccount.defaultIdentity.key,
      startKeys[0],
      "the default identity is unchanged when the first slot is kept"
    );

    // Move it back to the bottom.
    list.selectedIndex = 1;
    EventUtils.synthesizeMouseAtCenter(
      doc.getElementById("moveBottomButton"),
      {},
      win
    );
    Assert.deepEqual(
      listedKeys(win),
      startKeys,
      "Move to Bottom restores the original order"
    );

    // The pinned default (index 0) has its move buttons disabled.
    list.selectedIndex = 0;
    Assert.ok(
      doc.getElementById("moveUpButton").disabled,
      "Move Up is disabled on the pinned default row"
    );
    Assert.ok(
      doc.getElementById("moveTopButton").disabled,
      "Move to Top is disabled on the pinned default row"
    );

    // Alt+Down on the second row moves it down through the keyboard shortcut.
    list.selectedIndex = 1;
    EventUtils.synthesizeKey("VK_DOWN", { altKey: true }, win);
    Assert.deepEqual(
      listedKeys(win),
      movedUp,
      "Alt+Down moves the selected identity down"
    );

    await dialogClosed(win);
  });
});
