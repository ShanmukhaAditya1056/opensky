// Closing an app by name. A key or a click reaches whatever is in front, so
// ask that app's own window instead, wherever it is.
const apps = {
  edge: ["Microsoft Edge", "msedge.exe"],
  chrome: ["Google Chrome", "chrome.exe"],
  vscode: ["VS Code", "code.exe"],
  antigravity: ["Antigravity", "antigravity ide.exe", "antigravity.exe"],
  word: ["Word", "winword.exe"],
  excel: ["Excel", "excel.exe"],
  notepad: ["Notepad", "notepad.exe"],
  spotify: ["Spotify", "spotify.exe"],
  slack: ["Slack", "slack.exe"],
  discord: ["Discord", "discord.exe"],
  teams: ["Teams", "ms-teams.exe", "teams.exe"],
  whatsapp: ["WhatsApp", "whatsapp.exe", "whatsapp.root.exe"],
};
const closable = Object.freeze(Object.keys(apps));

// The top window of the app, as if its ✕ was pressed. The app can still ask
// about unsaved work, and Opensky leaves that question to the person.
function closeApp(name, desktop) {
  const [label, ...programs] = apps[name];
  const found = desktop
    .openWindows()
    .find(({ program }) => programs.includes(program.toLowerCase()));
  return {
    label,
    open: !!found,
    asked: !!found && desktop.askToClose(found.window),
  };
}

module.exports = { closable, closeApp };
