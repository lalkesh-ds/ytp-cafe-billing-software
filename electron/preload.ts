import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('ytpDesktop', {
  getApiBaseUrl: (): Promise<string> =>
    ipcRenderer.invoke('app:get-api-base-url'),
  openWhatsAppUrl: (url: string): Promise<boolean> =>
    ipcRenderer.invoke('app:open-external', url),
});
