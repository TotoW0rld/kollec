// Gestion de l'installation PWA (bouton natif sur Android/Chrome, instructions sur iOS).
import { useSyncExternalStore } from 'react'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: BeforeInstallPromptEvent | null = null
const ls = new Set<() => void>()

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  deferred = e as BeforeInstallPromptEvent
  ls.forEach((l) => l())
})
window.addEventListener('appinstalled', () => {
  deferred = null
  ls.forEach((l) => l())
})

export const useCanInstall = () =>
  useSyncExternalStore(
    (l) => {
      ls.add(l)
      return () => ls.delete(l)
    },
    () => !!deferred,
  )

export async function promptInstall() {
  if (!deferred) return false
  await deferred.prompt()
  const { outcome } = await deferred.userChoice
  deferred = null
  ls.forEach((l) => l())
  return outcome === 'accepted'
}
