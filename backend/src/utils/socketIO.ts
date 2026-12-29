/**
 * Socket.io server setup - real-time events for the waytovet platform.
 *
 * Events emitted by the server:
 *   - notification          → new notification for a user
 *   - consultation:update   → status change on a consultation
 *   - chat:message          → new chat message in a video session
 *   - booking:update        → booking status change
 *
 * Events received from clients:
 *   - authenticate          → client sends JWT to join their user room
 *   - join:consultation     → join a consultation-specific room
 *   - leave:consultation    → leave a consultation room
 *   - chat:send             → send a message to a consultation room
 */

import { Server as HTTPServer } from 'http'
import { Server, Socket } from 'socket.io'
import jwt from 'jsonwebtoken'
import config from '../config'
import logger from '../utils/logger'
import database from './database'

let io: Server | null = null

export function initSocketIO(httpServer: HTTPServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: config.cors.origin,
      credentials: true,
    },
    path: '/ws',
    transports: ['websocket', 'polling'],
  })

  io.on('connection', (socket: Socket) => {
    logger.info('Socket connected', { socketId: socket.id })

    // ── Authenticate: client must send a JWT to join their user room ──
    socket.on('authenticate', async (token: string) => {
      try {
        const decoded = jwt.verify(token, config.jwt.secret, { algorithms: ['HS256'] }) as any
        // An admin's view/act token never joins a live room: the person's own screens stay the only ones that get live pushes (EN-16).
        if (decoded.act) { socket.emit('auth_error', { message: 'Live updates are off while an admin has this account open.' }); return }
        const userId = decoded.userId
        // The same account rules as every request: a closed, frozen or suspended account, or a session ended by sign-out-everywhere, gets no live room (VPR-240).
        const u = await database.query('SELECT role, account_status, sessions_revoked_at FROM users WHERE id = $1', [userId])
        const row = u.rows[0]
        const revoked = row?.sessions_revoked_at ? Math.floor(new Date(row.sessions_revoked_at).getTime() / 1000) : 0
        if (!row || ['frozen', 'suspended', 'archived'].includes(row.account_status) || (revoked && typeof decoded.iat === 'number' && decoded.iat < revoked)) {
          socket.emit('auth_error', { message: 'Your session ended. Sign in again.' })
          return
        }
        socket.join(`user:${userId}`)
        // The role comes from the account as it is now, not the token: a role changed since sign-in (an admin
        // demoted, a vet's role removed) takes effect at once (launch audit S13).
        socket.join(`role:${row.role}`)
        socket.data.userId = userId
        socket.data.role = row.role
        socket.emit('authenticated', { userId })
        logger.info('Socket authenticated', { socketId: socket.id, userId })
      } catch {
        socket.emit('auth_error', { message: 'Invalid token' })
      }
    })

    // ── Join a consultation-specific room ────────────────────────────
    socket.on('join:consultation', async (consultationId: string) => {
      if (!socket.data.userId) {
        socket.emit('auth_error', { message: 'Authenticate first' })
        return
      }
      // Verify the socket user is a participant in this consultation (or admin)
      if (socket.data.role !== 'admin') {
        try {
          const check = await database.query(
            `SELECT 1 FROM consultations
             WHERE id = $1 AND (user_id = $2 OR veterinarian_id = $2)`,
            [consultationId, socket.data.userId]
          )
          if (!check.rows[0]) {
            socket.emit('auth_error', { message: 'You are not a participant in this consultation' })
            return
          }
        } catch {
          socket.emit('auth_error', { message: 'Unable to verify consultation access' })
          return
        }
      }
      socket.join(`consultation:${consultationId}`)
      logger.info('Socket joined consultation', { socketId: socket.id, consultationId })
    })

    socket.on('leave:consultation', (consultationId: string) => {
      socket.leave(`consultation:${consultationId}`)
    })

    // ── Real-time chat within a consultation ─────────────────────────
    socket.on('chat:send', (data: { consultationId: string; message: string; messageType?: string }) => {
      if (!socket.data.userId) {
        socket.emit('auth_error', { message: 'Authenticate first' })
        return
      }
      // join:consultation is the membership check; whoever did not pass it may not speak in the room.
      if (!socket.rooms.has(`consultation:${data?.consultationId}`)) {
        socket.emit('auth_error', { message: 'You are not a participant in this consultation' })
        return
      }
      const payload = {
        senderId: socket.data.userId,
        message: data.message,
        messageType: data.messageType || 'text',
        timestamp: new Date().toISOString(),
      }
      io?.to(`consultation:${data.consultationId}`).emit('chat:message', payload)
    })

    socket.on('disconnect', (reason) => {
      logger.info('Socket disconnected', { socketId: socket.id, reason })
    })
  })

  logger.info('Socket.IO initialised', { path: '/ws' })
  return io
}

/** Get the singleton Server instance (useful from services that want to emit) */
export function getIO(): Server | null {
  return io
}

/** Emit a notification to a specific user */
/** Ends every live connection of a person (their account was closed). */
export function dropUserSockets(userId: string): void {
  io?.in(`user:${userId}`).disconnectSockets(true)
}

export function emitToUser(userId: string, event: string, data: unknown): void {
  io?.to(`user:${userId}`).emit(event, data)
}

/** Emit to a consultation room */
export function emitToConsultation(consultationId: string, event: string, data: unknown): void {
  io?.to(`consultation:${consultationId}`).emit(event, data)
}

/** Emit a data:refresh event to a specific user */
export function emitDataRefresh(userId: string, type: string): void {
  io?.to(`user:${userId}`).emit('data:refresh', { type })
}

/** Emit a data:refresh event to all users with a specific role */
export function emitRoleRefresh(role: string, type: string): void {
  io?.to(`role:${role}`).emit('data:refresh', { type })
}

/** Emit a data:refresh event to all connected users (broadcast) */
export function emitBroadcastRefresh(type: string): void {
  io?.emit('data:refresh', { type })
}
