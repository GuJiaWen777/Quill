import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { createApi } from '../shared/bridge'
import type { IpcArgs, IpcChannel, IpcEventArgs, IpcEvent, IpcResult } from '../shared/ipc'

/**
 * Typed wrapper around invoke. The channel name and argument list must match
 * the contract in src/shared/ipc.ts, which the main process also implements.
 */
function invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResult<C>> {
  return ipcRenderer.invoke(channel, ...args) as Promise<IpcResult<C>>
}

function subscribe<E extends IpcEvent>(
  event: E,
  callback: (...args: IpcEventArgs<E>) => void
): () => void {
  const handler = (_event: unknown, ...args: unknown[]): void => {
    callback(...(args as IpcEventArgs<E>))
  }
  ipcRenderer.on(event, handler)
  return () => ipcRenderer.removeListener(event, handler)
}

const api = createApi(invoke, {
  inspectGithub: (url) => invoke('marketplace:inspectGithub', url),
  getFilePath: (file) => webUtils.getPathForFile(file),
  onSkillsChanged: (callback) => subscribe('skills:changed', callback),
  onQuickOpened: (callback) => subscribe('quick:opened', callback),
  theme: {
    get: () => invoke('theme:get'),
    setMode: (mode) => invoke('theme:setMode', mode),
    onChanged: (callback) => subscribe('theme:changed', callback)
  }
})

contextBridge.exposeInMainWorld('aibench', api)
