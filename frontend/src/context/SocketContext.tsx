/**
 * SocketContext - provides a singleton socket.io-client instance to the React tree.
 *
 * Usage:
 *   const { socket, connected } = useSocket()
 *   socket?.emit('chat:send', { consultationId, message })
 *   socket?.on('chat:message', handler)
 */

import React, { createContext, useContext, useEffect, useState } from 'react'
import { io, Socket } from 'socket.io-client'

interface SocketContextValue {
  socket: Socket | null
  connected: boolean
}

const SocketContext = createContext<SocketContextValue>({ socket: null, connected: false })

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null)
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    const token = localStorage.getItem('authToken')
    if (!token) return

    const s = io(window.location.origin, {
      path: '/ws',
      transports: ['websocket', 'polling'],
      withCredentials: true,
      autoConnect: true,
    })

    s.on('connect', () => {
      setConnected(true)
      // Authenticate right after connect, with the sign-in this device holds NOW (it changes after a refresh or a password change)
      s.emit('authenticate', localStorage.getItem('authToken') || token)
    })

    // The server ends every live connection of an account when its sign-ins end (password change, sign out everywhere, CPW-009).
    // socket.io does not reconnect after a server disconnect on its own: a device that still holds a sign-in reconnects once and
    // authenticates with it; an ended sign-in is refused there (auth_error) and gets no live messages.
    let lastServerDrop = 0
    s.on('disconnect', (reason) => {
      setConnected(false)
      if (reason !== 'io server disconnect' || !localStorage.getItem('authToken')) return
      const now = Date.now()
      if (now - lastServerDrop < 30000) return
      lastServerDrop = now
      setTimeout(() => { if (localStorage.getItem('authToken')) s.connect() }, 1000)
    })

    s.on('connect_error', (err) => {
      console.warn('[Socket] Connection error:', err.message)
      setConnected(false)
    })

    s.on('auth_error', () => {
      // Token may have been refreshed; re-try with current token
      const freshToken = localStorage.getItem('authToken')
      if (freshToken && freshToken !== token) {
        s.emit('authenticate', freshToken)
      }
    })

    // A new sign-in saved on this device (after a password change): reconnect at once with it, without waiting for the timer.
    const renewed = () => { if (!localStorage.getItem('authToken')) return; if (s.connected) s.disconnect(); s.connect() }
    window.addEventListener('waytovet:signin-renewed', renewed)

    setSocket(s)

    return () => {
      window.removeEventListener('waytovet:signin-renewed', renewed)
      s.disconnect()
      setSocket(null)
      setConnected(false)
    }
  }, [])

  return (
    <SocketContext.Provider value={{ socket, connected }}>
      {children}
    </SocketContext.Provider>
  )
}

export function useSocket(): SocketContextValue {
  return useContext(SocketContext)
}

export default SocketContext
