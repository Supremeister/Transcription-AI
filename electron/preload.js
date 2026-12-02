const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  setupAI: () => ipcRenderer.invoke('setup-ai'),
  onSetupProgress: (callback) => {
    ipcRenderer.on('setup-progress', (_, msg) => callback(msg));
  },
  getBotUsername: () => ipcRenderer.invoke('get-bot-username'),
  onBotUsername: (callback) => {
    ipcRenderer.on('bot-username', (_, username) => callback(username));
  },
  onUpdateAvailable: (callback) => {
    ipcRenderer.on('update-available', (_, info) => callback(info));
  },
  onUpdateDownloaded: (callback) => {
    ipcRenderer.on('update-downloaded', (_, info) => callback(info));
  },
  onUpdateState: (callback) => {
    ipcRenderer.on('update-state', (_, state) => callback(state));
  },
  getAppInfo: () => ipcRenderer.invoke('get-app-info'),
  getModelProgress: () => ipcRenderer.invoke('get-model-progress'),
  getActiveModel: () => ipcRenderer.invoke('get-active-model'),
  setActiveModel: (modelId) => ipcRenderer.invoke('set-active-model', modelId),
  listModels: () => ipcRenderer.invoke('models:list'),
  downloadModel: (modelId) => ipcRenderer.invoke('models:download', modelId),
  deleteModel: (modelId) => ipcRenderer.invoke('models:delete', modelId),
  onModelsProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('models:progress', handler);
    return () => ipcRenderer.removeListener('models:progress', handler);
  },
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  saveDiagnostics: () => ipcRenderer.invoke('save-diagnostics'),
  openLogFolder: () => ipcRenderer.invoke('open-log-folder'),
  getAppConfig: () => ipcRenderer.invoke('get-app-config'),
  saveAppConfig: (config) => ipcRenderer.invoke('save-app-config', config),
  openPiLogin: () => ipcRenderer.invoke('open-pi-login'),
});
