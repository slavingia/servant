// The setup window's only bridge: a short list of setup actions, nothing else of the Mac.
const { contextBridge, ipcRenderer } = require('electron');
const call = (name, ...args) => ipcRenderer.invoke('setup:' + name, ...args);
contextBridge.exposeInMainWorld('servantSetup', {
  state: () => call('state'),
  checkAnswers: answers => call('check-answers', answers),
  checkKey: key => call('check-key', key),
  detectGoogle: () => call('detect-google'),
  checkGoogle: google => call('check-google', google),
  googleSignIn: () => call('google-signin'),
  googleCancel: () => call('google-cancel'),
  start: answers => call('start', answers),
  skip: step => call('skip', step),
  invite: name => call('invite', name),
  people: () => call('people'),
  copy: text => call('copy', text),
  share: text => call('share', text),
  console: () => call('console'),
  join: () => call('join'),
  open: () => call('open'),
  onProgress: callback => ipcRenderer.on('setup:progress', (event, value) => callback(value)),
  onLog: callback => ipcRenderer.on('setup:log', (event, value) => callback(value)),
});
