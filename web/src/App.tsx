import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { setAppBadge } from './badge'
import { api, isAlreadyDecided, watchEvents, type Bot, type Conversation, type Notice, type ProviderInfo, type ProviderStatus, type Section } from './api'
import { PALETTE, SHAPES } from './Avatar'
import { applyAccent, applyTopBotSize } from './theme'
import type { BotTemplate } from './templates'
import { Toasts, type Toast } from './Toasts'
import { Sidebar } from './Sidebar'
import { ChatView } from './ChatView'
import { RightPanel } from './RightPanel'
import { GroupDialog, PromptDialog } from './Modals'
import { NewChatPalette } from './NewChatPalette'
import { PairView } from './PairView'
import { LoginScreen, useAuth } from './Login'
import { isMobileNow, useIsMobile, useSwipeBack } from './mobile'
import { useUpdateCheck } from './update'
import { SearchPalette } from './SearchPalette'
import { FilePreview, type FileRef } from './Files'
import { SkillEditor } from './Skills'
import { TodayView, dayRange } from './Today'
import { RoutinePlan } from './RoutinePlan'
import { ComputerTab } from './ComputerTab'
import { FocusTabs, FocusTop, MadeView, RoutinesView, TasksView, type FocusTab } from './Focus'
import { flushOutbox } from './outbox'

// Einstellungen und Verbindungen laden erst beim Öffnen: Die App startet so schneller
const SettingsDialog = lazy(() => import('./Dialogs').then((m) => ({ default: m.SettingsDialog })))
const Marketplace = lazy(() => import('./Marketplace').then((m) => ({ default: m.Marketplace })))
import { refreshPush } from './webPush'

type Dialog =
  | { type: 'group' }
  | { type: 'connections' }
  | { type: 'settings' }
  | { type: 'palette' }
  | { type: 'search' }
  | { type: 'file'; file: FileRef }
  | { type: 'skill'; skillId: string | null }
  | { type: 'section'; moveChatId?: string }
  | { type: 'rename'; conversation: Conversation }
  | { type: 'renameSection'; section: Section }

export function App() {
  const { state: auth, login } = useAuth()
  const mobile = useIsMobile()
  // Am Handy ist immer nur eine Spalte zu sehen: die Liste oder der Chat
  const [mobileChat, setMobileChat] = useState(false)
  /** Was ohne offenen Chat zu sehen ist: Startseite „Heute“ oder der Wochenplan der Routinen */
  const [home, setHome] = useState<'today' | 'routines'>('today')
  const [bots, setBots] = useState<Bot[]>([])
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [sections, setSections] = useState<Section[]>([])
  const [providers, setProviders] = useState<ProviderInfo[]>([])
  const [status, setStatus] = useState<ProviderStatus | null>(null)
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem('activeChat'))
  const [rightOpen, setRightOpen] = useState(() => localStorage.getItem('rightOpen') === '1' && !isMobileNow())
  // Schmale Seitenleiste nur mit Avataren (am Computer); Strg+B schaltet um, gilt pro Gerät
  const [narrow, setNarrow] = useState(() => {
    try {
      return localStorage.getItem('mybot.sidebarNarrow') === '1'
    } catch {
      return false
    }
  })
  const toggleNarrow = () =>
    setNarrow((v) => {
      try {
        localStorage.setItem('mybot.sidebarNarrow', v ? '0' : '1')
      } catch {
        // ohne Speicher gilt es nur bis zum Neuladen
      }
      return !v
    })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        toggleNarrow()
      }
      // Strg+K (Mac: ⌘K): globale Suche
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setDialog((d) => (d?.type === 'search' ? null : { type: 'search' }))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [pair, setPair] = useState<{ a: string; b: string } | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const updatePending = useUpdateCheck()
  /** Was auf dich wartet (Zahl neben „Heute“) und dein Name für die Begrüßung */
  const [todayCount, setTodayCount] = useState(0)
  const [userName, setUserName] = useState('')
  const activeRef = useRef<string | null>(activeId)
  activeRef.current = activeId

  // Läuft schon ein Neuladen, wird nur einmal danach noch nachgeladen (statt viele Abfragen gleichzeitig)
  const reloading = useRef<Promise<void> | null>(null)
  const reloadAgain = useRef(false)
  const reload = useCallback(async (): Promise<void> => {
    if (reloading.current) {
      reloadAgain.current = true
      return reloading.current
    }
    const run = (async () => {
      do {
        reloadAgain.current = false
        try {
          const [b, c, s] = await Promise.all([api.bots(), api.conversations(), api.sections()])
          setBots(b)
          setConversations(c)
          setSections(s)
        } catch (e) {
          setError((e as Error).message)
        }
      } while (reloadAgain.current)
    })()
    reloading.current = run
    try {
      await run
    } finally {
      reloading.current = null
    }
  }, [])

  useEffect(() => {
    if (auth !== 'ok') return
    const { start, end } = dayRange()
    api.today(start, end).then((t) => setTodayCount(t.waiting.length)).catch(() => {})
  }, [auth, revision])

  // Zahl am App-Symbol (Handy-App, Windows, Mac): ungelesene Chats
  const unreadCount = conversations.filter((c) => c.unread && !c.hidden).length
  useEffect(() => {
    if (auth !== 'ok') return
    setAppBadge(unreadCount)
  }, [unreadCount, auth])

  useEffect(() => {
    if (auth !== 'ok') return
    reload()
    // Akzentfarbe gilt für alle Geräte: Stand vom Server übernehmen
    api.settings().then((s) => {
      applyAccent(s.accentColor)
      applyTopBotSize(s.topBotSize)
      setUserName(s.userName)
    }).catch(() => {})
    api.providers().then(setProviders).catch((e) => setError(e.message))
    api.providerStatus().then(setStatus).catch(() => {})
  }, [reload, auth])

  // Der Server meldet Änderungen (neue Nachrichten, Routinen …) und Benachrichtigungen.
  useEffect(() => {
    if (auth !== 'ok') return
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = watchEvents({
      onChanged: () => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          reload()
          setRevision((r) => r + 1)
        }, 250)
      },
      onDismiss: (approvalMessageId) => setToasts((t) => t.filter((x) => x.approvalMessageId !== approvalMessageId)),
      onNotify: (n: Notice) => {
        if (activeRef.current === n.chatId && !document.hidden) return
        setToasts((t) => [...t, { ...n, id: Date.now() + Math.random() }])
        // In der Desktop-App kümmert sich das Programm selbst um Windows-Hinweise.
        if (!window.mybotDesktop && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
          new Notification(n.title, { body: n.body, icon: n.botId ? `/api/bots/${encodeURIComponent(n.botId)}/icon` : undefined })
        }
      },
    })
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [auth, reload])

  // Klick auf einen Windows-Hinweis der Desktop-App öffnet den passenden Chat.
  useEffect(() => window.mybotDesktop?.onOpenChat((chatId) => select(chatId)), [])

  // Dasselbe für Push-Hinweise der installierten Web-App: der Service Worker meldet den Klick oder öffnet die App mit ?chat=…
  useEffect(() => {
    if (auth !== 'ok') return
    const url = new URL(location.href)
    const fromUrl = url.searchParams.get('chat')
    if (fromUrl) {
      select(fromUrl)
      url.searchParams.delete('chat')
      history.replaceState(null, '', url.pathname + url.search + url.hash)
    }
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'open-chat' && e.data.chatId) select(e.data.chatId)
    }
    void refreshPush()
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage)
  }, [auth])

  // Suchtreffer: diese Nachricht anspringen bzw. diese Routine öffnen, sobald der Chat geladen ist
  const [focus, setFocus] = useState<{ chatId: string; messageId?: string; routineId?: string; at: number } | null>(null)

  const select = (id: string | null) => {
    if (id) setTab('chat')
    setPair(null)
    setActiveId(id)
    setMobileChat(!!id)
    try {
      id ? localStorage.setItem('activeChat', id) : localStorage.removeItem('activeChat')
    } catch {}
  }

  const toggleRight = () =>
    setRightOpen((open) => {
      // Die Einstellung gilt für den großen Bildschirm; am Handy ist das Panel nur ein vorübergehendes Vollbild.
      if (!isMobileNow()) {
        try {
          localStorage.setItem('rightOpen', open ? '0' : '1')
        } catch {}
      }
      return !open
    })

  // Arbeitest du am Computer, piepst das Handy erst später (Server: events.ts). Höchstens alle 30 Sekunden melden.
  useEffect(() => {
    if (mobile || auth !== 'ok') return
    let last = 0
    const ping = () => {
      if (Date.now() - last < 30_000) return
      last = Date.now()
      api.activity().catch(() => {})
    }
    window.addEventListener('keydown', ping)
    window.addEventListener('pointerdown', ping)
    return () => {
      window.removeEventListener('keydown', ping)
      window.removeEventListener('pointerdown', ping)
    }
  }, [mobile, auth])

  // Ohne Netz: Hinweis oben, vorgemerkte Nachrichten gehen raus, sobald es wieder da ist
  const [offline, setOffline] = useState(!navigator.onLine)
  useEffect(() => {
    if (auth !== 'ok') return
    const goOnline = () => {
      setOffline(false)
      flushOutbox().then((n) => void (n && reload()))
    }
    const goOffline = () => setOffline(true)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    if (navigator.onLine) goOnline()
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [auth])

  // Ein Knopf im Chat (z. B. „Anmeldung prüfen“ bei einem Fehler) öffnet die Einstellungen
  useEffect(() => {
    const open = () => setDialog({ type: 'settings' })
    window.addEventListener('mybot:settings', open)
    return () => window.removeEventListener('mybot:settings', open)
  }, [])

  const active = conversations.find((c) => c.id === activeId)

  // Ein Hauptbot für alles (wie ChatGPT Dots und Claude Duet): Ist einer gewählt, gibt es statt der Chatliste
  // drei Bereiche: Chat mit ihm, Aufgaben und Erstellt. Andere Chats bleiben gespeichert (Suche, Aufgaben).
  const mainBot = bots.find((b) => b.primary)
  const mainChat = mainBot && conversations.find((c) => c.kind === 'dm' && c.botIds[0] === mainBot.id)
  const [tab, setTab] = useState<FocusTab>('chat')
  /** Der offene Chat: mit Hauptbot nur im Bereich „Chat“ (ohne Auswahl seiner), sonst der gewählte */
  const focusActive = mainChat ? (tab === 'chat' ? active ?? mainChat : undefined) : active
  const [allRoutines, setAllRoutines] = useState(false)
  // Die App startet im Chat des Hauptbots, außer sie wurde über einen Hinweis zu einem anderen Chat geöffnet
  const started = useRef(new URL(location.href).searchParams.has('chat'))
  useEffect(() => {
    if (started.current || conversations.length === 0 || bots.length === 0) return
    started.current = true
    if (mainChat) select(mainChat.id)
  }, [conversations, bots])
  /** Kopfzeile mit Menü, Hauptbot und Konto; mit Zurück, wenn ein anderer Chat oder die Routinen offen sind */
  const focusTop = (title?: React.ReactNode) =>
    mainBot && (
      <FocusTop
        bot={mainBot}
        running={!!mainChat?.running}
        userName={userName}
        title={title}
        onBack={focusBack ?? undefined}
        onBot={tab === 'chat' ? toggleRight : () => openTab('chat')}
        onSearch={() => setDialog({ type: 'search' })}
        onRoutines={() => { setTab('tasks'); setAllRoutines(true) }}
        onOpenConnections={() => setDialog({ type: 'connections' })}
        onSettings={() => setDialog({ type: 'settings' })}
        onLogout={() => api.logout().finally(() => location.reload())}
      />
    )
  const openTab = (t: FocusTab) => {
    setTab(t)
    setAllRoutines(false)
    setPair(null)
    if (t === 'chat' && mainChat) select(mainChat.id)
  }
  // Beim ersten Laden eine gemerkte, inzwischen gelöschte Unterhaltung nicht anzeigen.
  useEffect(() => {
    if (activeId && conversations.length > 0 && !active) select(null)
  }, [activeId, conversations, active])

  const close = () => setDialog(null)

  // Handy: vom linken Rand nach rechts wischen = Zurück (Details → Chat, Zweier-Ansicht → Chat, Chat → Liste)
  // Mit Hauptbot gibt es keine Liste: Zurück führt aus einem anderen Chat oder dem Wochenplan zu den Aufgaben
  const focusBack = !mainChat ? null : tab === 'chat' && active && active.id !== mainChat.id ? () => { select(mainChat.id); setTab('tasks') } : tab === 'tasks' && allRoutines ? () => setAllRoutines(false) : null
  const swipeTarget: 'right' | 'pair' | 'chat' | null = !mobile || dialog ? null : active && rightOpen ? 'right' : pair ? 'pair' : (mainChat ? focusBack : mobileChat) ? 'chat' : null
  useSwipeBack(
    swipeTarget && (() => (swipeTarget === 'right' ? toggleRight() : swipeTarget === 'pair' ? setPair(null) : focusBack ? focusBack() : setMobileChat(false))),
    () => document.querySelector<HTMLElement>(swipeTarget === 'right' ? '.app.mobile .right' : '.app.mobile main'),
    swipeTarget === 'chat',
  )

  /** Neuer Bot sofort (wie bei Grok Bot): ohne Formular anlegen, der Bot stellt sich im Chat vor und lernt dich kennen. */
  /** Neuer Bot: ohne Vorlage mit Kennenlernen im Chat, mit Vorlage gleich fertig (Name, Label, Anweisungen). */
  const newBot = async (template?: BotTemplate) => {
    close()
    try {
      const provider = providers[0]?.id ?? 'claude'
      // Gibt es den Namen schon, bekommt der neue eine Nummer („Lena 2“)
      const taken = new Set(bots.map((b) => b.name.toLowerCase()))
      let name = template?.name ?? 'Neuer Teammate'
      for (let i = 2; template && taken.has(name.toLowerCase()); i++) name = `${template.name} ${i}`
      const created = await api.createBot({
        name,
        role: template?.role,
        instructions: template?.instructions,
        provider,
        model: providers[0]?.models[0]?.id ?? '',
        color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
        shape: SHAPES[Math.floor(Math.random() * SHAPES.length)].id,
      })
      await reload()
      select(created.chatId)
      if (!template) await api.startOnboarding(created.id)
    } catch (e) {
      alert((e as Error).message)
    }
  }

  const palette = dialog?.type === 'palette' && (
    <NewChatPalette
      bots={bots}
      conversations={conversations}
      onClose={close}
      onOpen={select}
      onNewBot={() => newBot()}
      onTemplate={newBot}
      onNewGroup={() => setDialog({ type: 'group' })}
    />
  )

  if (auth === 'checking') return null
  if (auth === 'needed') return <LoginScreen onLogin={login} />

  return (
    <div className={`app ${mainChat ? 'focus' : ''} ${mobile ? `mobile ${mobileChat || mainChat ? 'show-chat' : 'show-list'}` : ''} ${focusActive && rightOpen ? 'with-right' : ''} ${narrow && !mobile && !mainChat ? 'narrow-side' : ''}`}>
      {offline ? (
        <div className="banner top-banner offline-banner">Kein Netz. Du siehst den letzten Stand, neue Nachrichten gehen raus, sobald du wieder online bist.</div>
      ) : (
        error && <div className="banner top-banner">{error}</div>
      )}
      {mobile && palette}
      {mainChat && mainBot ? null : (
      <Sidebar
        bots={bots}
        conversations={conversations}
        sections={sections}
        activeId={activeId}
        onSelect={select}
        onChanged={reload}
        onNewChat={() => setDialog({ type: 'palette' })}
        onSearch={() => setDialog({ type: 'search' })}
        onSettings={() => setDialog({ type: 'settings' })}
        onLogout={() => api.logout().finally(() => location.reload())}
        onNewSection={(moveChatId) => setDialog({ type: 'section', moveChatId })}
        onRename={(conversation) => setDialog({ type: 'rename', conversation })}
        onRenameSection={(section) => setDialog({ type: 'renameSection', section })}
        onOpenConnections={() => setDialog({ type: 'connections' })}
        narrow={narrow && !mobile}
        onToggleNarrow={mobile ? undefined : toggleNarrow}
        mobile={mobile}
        onToday={() => {
          select(null)
          setPair(null)
          setHome('today')
          if (mobile) setMobileChat(true)
        }}
        todayCount={todayCount}
        todayActive={home === 'today' && !active && !pair && (!mobile || mobileChat)}
        onRoutines={() => {
          select(null)
          setPair(null)
          setHome('routines')
          if (mobile) setMobileChat(true)
        }}
        routinesActive={home === 'routines' && !active && !pair && (!mobile || mobileChat)}
      />
      )}

      <main>
        {!mobile && palette}
        {mainChat && mainBot ? (
          <>
            {pair ? (
              <PairView a={pair.a} b={pair.b} bots={bots} revision={revision} onClose={() => setPair(null)} />
            ) : tab === 'chat' && focusActive ? (
              <ChatView key={focusActive.id} chatId={focusActive.id} focus={focus?.chatId === focusActive.id ? focus : undefined} allBots={bots} onOpenPair={(x, y) => setPair({ a: x, b: y })} rightOpen={rightOpen} onToggleRight={toggleRight} onChanged={reload} memberKey={focusActive.botIds.join(',')} live
                top={focusTop(focusActive.id === mainChat.id ? undefined : <strong className="focus-title-small">{focusActive.title}</strong>)}
              />
            ) : (
              <div className="focus-scroll">
                <div className="topbar focus-topbar">{focusTop()}</div>
                {tab === 'tasks' && allRoutines ? (
                  <RoutinesView mainBotId={mainBot.id} revision={revision} />
                ) : tab === 'tasks' ? (
                  <TasksView
                    bots={bots}
                    conversations={conversations}
                    mainBotId={mainBot.id}
                    revision={revision}
                    onOpenChat={(chatId, messageId) => {
                      select(chatId)
                      setFocus(messageId ? { chatId, messageId, at: Date.now() } : null)
                    }}
                  />
                ) : tab === 'computer' ? (
                  <div className="focus-page focus-computer">
                    <h1 className="focus-title">Computer</h1>
                    <ComputerTab bot={mainBot} />
                  </div>
                ) : (
                  <MadeView bots={bots} revision={revision} onOpenFile={(file) => setDialog({ type: 'file', file })} />
                )}
              </div>
            )}
            {!pair && !(mobile && rightOpen) && <FocusTabs tab={tab} onTab={openTab} waiting={todayCount} />}
          </>
        ) : pair ? (
          <PairView a={pair.a} b={pair.b} bots={bots} revision={revision} onClose={() => setPair(null)} />
        ) : active ? (
          <ChatView key={active.id} chatId={active.id} focus={focus?.chatId === active.id ? focus : undefined} allBots={bots} onOpenPair={(x, y) => setPair({ a: x, b: y })} onBack={mobile ? () => setMobileChat(false) : undefined} rightOpen={rightOpen} onToggleRight={toggleRight} onChanged={reload} memberKey={active.botIds.join(',')} live={!mobile || mobileChat} />
        ) : conversations.length && home === 'routines' ? (
          <RoutinePlan
            bots={bots}
            revision={revision}
            chatOf={(botId) => conversations.find((c) => c.kind === 'dm' && c.botIds[0] === botId)?.id}
            onOpenChat={select}
            onBack={mobile ? () => setMobileChat(false) : undefined}
          />
        ) : conversations.length ? (
          <TodayView
            bots={bots}
            conversations={conversations}
            revision={revision}
            userName={userName}
            onOpenChat={(chatId, messageId) => {
              select(chatId)
              setFocus(messageId ? { chatId, messageId, at: Date.now() } : null)
            }}
            onOpenFile={(file) => setDialog({ type: 'file', file })}
            onBack={mobile ? () => setMobileChat(false) : undefined}
          />
        ) : (
          <div className="empty">
            <h2>Willkommen</h2>
            <p>Lege mit ＋ links oben deinen ersten Teammate an.</p>
          </div>
        )}
      </main>

      {focusActive && rightOpen && (
        <RightPanel
          key={focusActive.id}
          conversation={focusActive}
          bots={bots}
          providers={providers}
          noComputer={!!mainChat}
          onClose={toggleRight}
          onChanged={reload}
          revision={revision}
          onDeleted={() => {
            select(null)
            reload()
          }}
        />
      )}

      {dialog?.type === 'group' && (
        <GroupDialog
          bots={bots}
          onClose={close}
          onCreate={async (ids, title) => {
            close()
            try {
              const { id } = await api.createGroup(ids, title.trim() || undefined)
              await reload()
              select(id)
            } catch (e) {
              setError((e as Error).message)
            }
          }}
        />
      )}
      {dialog?.type === 'section' && (
        <PromptDialog
          title="Neuer Bereich"
          label="Name des Bereichs"
          confirm="Erstellen"
          onClose={close}
          onSubmit={async (name) => {
            const moveChatId = dialog.moveChatId
            close()
            const section = await api.createSection(name)
            if (moveChatId) await api.patchChat(moveChatId, { sectionId: section.id })
            reload()
          }}
        />
      )}
      {dialog?.type === 'rename' && (
        <PromptDialog
          title={dialog.conversation.kind === 'dm' ? 'Bot umbenennen' : 'Gruppe umbenennen'}
          label="Neuer Name"
          initial={dialog.conversation.title}
          confirm="Speichern"
          onClose={close}
          onSubmit={async (name) => {
            const c = dialog.conversation
            close()
            try {
              if (c.kind === 'dm') await api.updateBot(c.botIds[0], { name })
              else await api.patchChat(c.id, { title: name })
              reload()
            } catch (e) {
              setError((e as Error).message)
            }
          }}
        />
      )}
      {updatePending && (
        <button className="update-pill" onClick={() => location.reload()} title="Es gibt eine neue Version von My Bot">
          Neue Version · neu laden
        </button>
      )}
      <Toasts
        toasts={toasts}
        bots={bots}
        onDecide={(t, decision) =>
          api
            .decide(t.chatId, t.approvalMessageId ?? '', decision)
            .then(() => setToasts((all) => all.filter((x) => x.id !== t.id)))
            .catch((e) => {
              // Schon anderswo entschieden: Der Hinweis ist überholt und verschwindet einfach.
              if (isAlreadyDecided(e)) setToasts((all) => all.filter((x) => x.id !== t.id))
              else setError((e as Error).message)
            })
        }
        onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))}
        onOpen={(t) => {
          if (t.chatId) select(t.chatId)
          setToasts((all) => all.filter((x) => x.id !== t.id))
        }}
      />
      {dialog?.type === 'renameSection' && (
        <PromptDialog
          title="Bereich umbenennen"
          label="Neuer Name"
          initial={dialog.section.name}
          confirm="Speichern"
          onClose={close}
          onSubmit={async (name) => {
            const id = dialog.section.id
            close()
            try {
              await api.renameSection(id, name)
              reload()
            } catch (e) {
              setError((e as Error).message)
            }
          }}
        />
      )}
      <Suspense fallback={null}>
        {dialog?.type === 'settings' && <SettingsDialog providers={providers} status={status} onClose={close} />}
        {dialog?.type === 'connections' && <Marketplace bots={bots} onClose={close} />}
      </Suspense>
      {dialog?.type === 'search' && (
        <SearchPalette
          conversations={conversations}
          bots={bots}
          onClose={close}
          targets={{
            onChat: (chatId, f) => {
              select(chatId)
              setFocus(f ? { chatId, ...f, at: Date.now() } : null)
            },
            // Nach dem Schließen der Suche öffnen (setDialog im selben Schritt würde sonst überschrieben)
            onFile: (file) => setTimeout(() => setDialog({ type: 'file', file })),
            onSkill: (skillId) => setTimeout(() => setDialog({ type: 'skill', skillId })),
            onSettings: () => setTimeout(() => setDialog({ type: 'settings' })),
            onConnections: () => setTimeout(() => setDialog({ type: 'connections' })),
            onNewChat: () => setTimeout(() => setDialog({ type: 'palette' })),
          }}
        />
      )}
      {dialog?.type === 'file' && <FilePreview file={dialog.file} onClose={close} />}
      {dialog?.type === 'skill' && <SkillEditor skillId={dialog.skillId} bots={bots} onClose={close} />}
    </div>
  )
}
