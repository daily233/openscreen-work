// This build ships with the update checker removed.
//
// Upstream's updater asks GitHub for the latest release, downloads an installer in the
// background and offers to restart into it. None of that belongs in a locally built copy: the
// feed would hand this machine an official installer that overwrites the modifications, and the
// background download competes with the encoder during a take.
//
// One constant, read by every gate (menu, tray, HUD badge, editor menu, IPC handlers and the
// background timer), so "is the updater on?" cannot be answered two different ways. Flip it to
// false to get upstream's behaviour back.
export const UPDATES_DISABLED = true;
