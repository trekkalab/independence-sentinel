/**
 * The Independence Sentinel | PWA Install & Web Push Notification Client
 *
 * - Registers /sw.js cleanly on all pages.
 * - Handles native Android/Desktop beforeinstallprompt + iOS Safari "Add to Home Screen" guide.
 * - Manages Web Push subscriptions (VAPID P-256) via /api/push for both readers and editors.
 */
(function () {
  'use strict'

  var deferredPrompt = null
  var swRegPromise = null

  function isStandalone() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
    )
  }

  function isIosSafari() {
    var ua = window.navigator.userAgent || ''
    var isIos = /iphone|ipad|ipod/i.test(ua)
    var isWebkit = /webkit/i.test(ua) && !/crios|fxios|edgios/i.test(ua)
    return isIos && isWebkit
  }

  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - (base64String.length % 4)) % 4)
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
    var rawData = window.atob(base64)
    var outputArray = new Uint8Array(rawData.length)
    for (var i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i)
    }
    return outputArray
  }

  function registerSw() {
    if (!('serviceWorker' in navigator)) return Promise.resolve(null)
    if (!swRegPromise) {
      swRegPromise = navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () {
        return null
      })
    }
    return swRegPromise
  }

  function supportsPush() {
    return (
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window
    )
  }

  async function getPushState() {
    if (!supportsPush()) {
      return {
        supported: false,
        needsIosInstall: isIosSafari() && !isStandalone(),
        permission: 'unsupported',
        subscribed: false,
      }
    }
    var reg = await registerSw()
    if (!reg) {
      return { supported: false, needsIosInstall: false, permission: Notification.permission, subscribed: false }
    }
    var sub = await reg.pushManager.getSubscription()
    return {
      supported: true,
      needsIosInstall: false,
      permission: Notification.permission,
      subscribed: Boolean(sub),
      subscription: sub,
    }
  }

  async function subscribePush(role) {
    if (!supportsPush()) {
      if (isIosSafari() && !isStandalone()) {
        throw new Error('On iPhone/iPad, tap Share → Add to Home Screen first, then open the installed app to enable notifications.')
      }
      throw new Error('Push notifications are not supported in this browser.')
    }

    var perm = await Notification.requestPermission()
    if (perm !== 'granted') {
      throw new Error('Notification permission was declined. You can allow it anytime in your browser settings.')
    }

    var reg = await registerSw()
    if (!reg) throw new Error('Service worker failed to register.')
    await navigator.serviceWorker.ready

    var keyRes = await fetch('/api/push', { credentials: 'same-origin' })
    var keyData = await keyRes.json().catch(function () {
      return {}
    })
    if (!keyRes.ok || !keyData.publicKey) {
      throw new Error(keyData.error || 'Push notifications are not configured yet.')
    }

    var sub = await reg.pushManager.getSubscription()
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
      })
    }

    var saveRes = await fetch('/api/push', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'subscribe',
        role: role === 'editor' ? 'editor' : 'reader',
        subscription: sub.toJSON(),
      }),
    })
    var saveData = await saveRes.json().catch(function () {
      return {}
    })
    if (!saveRes.ok) {
      throw new Error(saveData.error || 'Could not save notification subscription.')
    }
    if (typeof window.sentinelTrack === 'function') {
      window.sentinelTrack('push_subscribed', { role: role === 'editor' ? 'editor' : 'reader' })
    }
    return saveData
  }

  async function unsubscribePush() {
    var reg = await registerSw()
    if (!reg) return { ok: true }
    var sub = await reg.pushManager.getSubscription()
    if (sub) {
      var endpoint = sub.endpoint
      await sub.unsubscribe().catch(function () {})
      await fetch('/api/push', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unsubscribe', endpoint: endpoint }),
      }).catch(function () {})
    }
    return { ok: true }
  }

  function updateInstallButtons() {
    var btns = document.querySelectorAll('[data-pwa-install]')
    var installed = isStandalone()
    var showIosHint = !installed && !deferredPrompt && isIosSafari()
    Array.prototype.forEach.call(btns, function (btn) {
      var alwaysShow = btn.getAttribute('data-always-show') === 'true'
      if (installed) {
        if (alwaysShow) {
          btn.hidden = false
          btn.disabled = true
          btn.textContent = 'Sentinel App Installed ✓'
        } else {
          btn.hidden = true
        }
      } else if (deferredPrompt || showIosHint || alwaysShow) {
        btn.hidden = false
        btn.disabled = false
        if (showIosHint && !btn.getAttribute('data-ios-labeled')) {
          btn.setAttribute('data-ios-labeled', '1')
          btn.textContent = btn.getAttribute('data-ios-label') || 'Install App (iOS)'
        }
      }
    })
  }

  async function triggerInstall(statusTarget) {
    if (deferredPrompt) {
      deferredPrompt.prompt()
      var choice = await deferredPrompt.userChoice.catch(function () {
        return { outcome: 'dismissed' }
      })
      deferredPrompt = null
      updateInstallButtons()
      if (choice && choice.outcome === 'accepted' && typeof window.sentinelTrack === 'function') {
        window.sentinelTrack('pwa_installed', {})
      }
      return choice
    }
    var msg = isIosSafari()
      ? 'To install on iPhone/iPad: tap the Share button in Safari, then tap "Add to Home Screen".'
      : 'To install the Sentinel app: open your browser menu (⋮ or Share) and choose "Install app" or "Add to Home Screen".'
    if (statusTarget) {
      statusTarget.textContent = msg
      statusTarget.hidden = false
    } else {
      window.alert(msg)
    }
    return { outcome: isIosSafari() ? 'ios_instructions' : 'browser_instructions' }
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault()
    deferredPrompt = e
    updateInstallButtons()
  })

  window.addEventListener('appinstalled', function () {
    deferredPrompt = null
    updateInstallButtons()
  })

  window.sentinelPwa = {
    isStandalone: isStandalone,
    isIosSafari: isIosSafari,
    supportsPush: supportsPush,
    getPushState: getPushState,
    subscribePush: subscribePush,
    unsubscribePush: unsubscribePush,
    triggerInstall: triggerInstall,
  }

  function bindAutoWidgets() {
    updateInstallButtons()

    document.addEventListener('click', function (e) {
      var installBtn =
        e.target && e.target.closest ? e.target.closest('[data-pwa-install]') : null
      if (installBtn) {
        e.preventDefault()
        var statusId = installBtn.getAttribute('data-status-target')
        var statusEl = statusId ? document.getElementById(statusId) : null
        triggerInstall(statusEl)
      }
    })

    // Wire any declarative push toggle button [data-pwa-push]
    var pushBtns = document.querySelectorAll('[data-pwa-push]')
    if (!pushBtns.length) return

    getPushState().then(function (st) {
      Array.prototype.forEach.call(pushBtns, function (btn) {
        var role = btn.getAttribute('data-pwa-push') || 'reader'
        var statusId = btn.getAttribute('data-status-target')
        var statusEl = statusId ? document.getElementById(statusId) : null

        function setLabel(subscribed) {
          btn.setAttribute('data-subscribed', subscribed ? '1' : '0')
          if (subscribed) {
            btn.textContent =
              btn.getAttribute('data-label-on') ||
              (role === 'editor' ? 'Push Alerts On (Disable)' : 'Notifications On (Disable)')
          } else {
            btn.textContent =
              btn.getAttribute('data-label-off') ||
              (role === 'editor' ? 'Enable Push Alerts' : 'Enable Push Notifications')
          }
        }

        function setStatus(msg) {
          if (!statusEl) return
          statusEl.textContent = msg || ''
          statusEl.hidden = !msg
        }

        setLabel(st.subscribed)
        if (!st.supported && st.needsIosInstall) {
          setStatus('On iPhone/iPad, install this app via Share → Add to Home Screen to turn on push notifications.')
        }

        btn.addEventListener('click', async function () {
          btn.disabled = true
          try {
            var isSub = btn.getAttribute('data-subscribed') === '1'
            if (isSub) {
              await unsubscribePush()
              setLabel(false)
              setStatus('Push notifications disabled on this device.')
            } else {
              await subscribePush(role)
              setLabel(true)
              setStatus(
                role === 'editor'
                  ? 'Editor push alerts enabled! You will get notified here whenever the gatherer finds new events.'
                  : 'Push notifications enabled! You will get alerted when Thursday editions and big local updates drop.'
              )
            }
          } catch (err) {
            setStatus((err && err.message) || 'Could not update push notification settings.')
          } finally {
            btn.disabled = false
          }
        })
      })
    })
  }

  registerSw()
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindAutoWidgets)
  } else {
    bindAutoWidgets()
  }
})()
