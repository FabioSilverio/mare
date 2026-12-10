import { create } from 'zustand'
import type { UpdateStatus } from '../../../preload/index.d'
import { useApp } from './store'

interface UpdaterState {
  status: UpdateStatus
  current: string
}

export const useUpdater = create<UpdaterState>(() => ({ status: { state: 'idle' }, current: '' }))

let started = false

/** Mirror the main-process updater state and nudge the user once per new version. */
export function startUpdater(): void {
  if (started) return
  started = true
  let announced = ''
  const apply = (status: UpdateStatus) => {
    useUpdater.setState({ status })
    const toast = useApp.getState().toast
    if (status.state === 'available' && announced !== status.version) {
      announced = status.version
      toast(`Nova versão ${status.version} disponível`, { action: { label: 'Baixar', run: () => void window.mare.update.download() } })
    } else if (status.state === 'ready') {
      toast(`Versão ${status.version} pronta`, { tone: 'success', action: { label: 'Reiniciar', run: () => void window.mare.update.install() } })
    }
  }
  void window.mare.update.get().then(({ current, ...status }) => {
    useUpdater.setState({ current })
    apply(status as UpdateStatus)
  })
  window.mare.update.onStatus(apply)
}

/** One action for "the update button": check → download → install. */
export function updateAction(): void {
  const s = useUpdater.getState().status
  if (s.state === 'available' || s.state === 'error') void window.mare.update.download()
  else if (s.state === 'ready') void window.mare.update.install()
  else if (s.state !== 'downloading' && s.state !== 'checking') void window.mare.update.check()
}
