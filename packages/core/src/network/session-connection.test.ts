import type { SessionConnection } from './session-connection.js'
import { Deferred } from '@fuman/utils'
import { StubTelegramClient } from '@mtcute/test'
import { TlBinaryReader, TlBinaryWriter, TlUnknownObjectError } from '@mtcute/tl-runtime'
import Long from 'long'
import { describe, expect, it, vi } from 'vitest'

async function createConnection() {
  const client = new StubTelegramClient()
  await client.connect()

  const conn = client.mt.network._primaryDc!.main._connections[0] as SessionConnection & Record<string, any>

  return { client, conn }
}

function sendPing(conn: SessionConnection & Record<string, any>) {
  conn._session.lastPingTime = performance.now() - 1_000_000
  conn['_flush']()

  const msgId = conn._session.lastPingMsgId
  expect(msgId.isZero()).toBe(false)

  return {
    msgId,
    pingId: (conn._session.pendingMessages.get(msgId)! as any).pingId as Long,
  }
}

describe('SessionConnection', () => {
  describe('read timeout', () => {
    it('should reset the session when nothing was read for too long', async () => {
      const { client, conn } = await createConnection()

      const reset = vi.spyOn(conn, '_resetSession')
      conn._session.lastActivityTime = performance.now() - 1_000_000
      conn['_flush']()

      expect(reset).toHaveBeenCalledWith('read timeout')

      await client.destroy()
    })

    it('should not reset the session while the socket is not open yet', async () => {
      const { client, conn } = await createConnection()

      // own property, so that the getter on the prototype stays intact for other tests
      Object.defineProperty(conn, 'isConnected', { get: () => false })
      const reset = vi.spyOn(conn, '_resetSession')
      conn._session.lastActivityTime = performance.now() - 1_000_000
      conn['_flush']()

      expect(reset).not.toHaveBeenCalled()

      await client.destroy()
    })
  })

  describe('unknown objects', () => {
    const UNKNOWN_ID = 0xDEADBEEF

    it('should drop an unreadable update, re-init the connection and request the difference', async () => {
      const { client, conn } = await createConnection()

      const reset = vi.spyOn(conn, '_resetSession')
      const handle = vi.spyOn(conn, '_handleMessage')
      const onUpdate = vi.fn()
      conn.onUpdate.add(onUpdate)
      conn._session.initConnectionCalled = true
      conn.params.disableUpdates = false
      const unreadableMsgId = Long.fromBits(1, 0x5F00_0000, true)
      const ackMsgId = Long.fromBits(5, 0x5F00_0000, true)

      const w = TlBinaryWriter.manual(56)
      w.uint(0x73F1F8DC) // msg_container
      w.uint(2)
      w.long(unreadableMsgId)
      w.uint(1)
      w.uint(4)
      w.uint(UNKNOWN_ID)
      w.long(ackMsgId)
      w.uint(3)
      w.uint(12)
      w.uint(0x62D6B459) // mt_msgs_ack
      w.uint(0x1CB5C415) // vector
      w.uint(0)

      conn['_handleRawMessage'](Long.fromBits(9, 0x5F00_0000, true), 0, new TlBinaryReader(conn['_readerMap'], w.uint8View))

      expect(reset).not.toHaveBeenCalled()
      expect(conn._session.queuedAcks.some((it: Long) => it.eq(unreadableMsgId))).toBe(true)
      expect(handle).toHaveBeenCalledOnce()
      expect(handle).toHaveBeenCalledWith(ackMsgId, expect.anything())
      expect(conn._session.initConnectionCalled).toBe(false)
      expect(onUpdate).toHaveBeenCalledWith({ _: 'updatesTooLong' })

      await client.destroy()
    })

    it('should reject the request with an unreadable result without resetting the session', async () => {
      const { client, conn } = await createConnection()

      const reset = vi.spyOn(conn, '_resetSession')
      const reqMsgId = Long.fromNumber(4)
      const promise = new Deferred<unknown>()
      conn._session.pendingMessages.set(reqMsgId, {
        _: 'rpc',
        rpc: { method: 'help.getConfig', promise, data: new Uint8Array(), initConn: true },
      })
      conn._session.initConnectionCalled = false

      const w = TlBinaryWriter.manual(16)
      w.uint(0xF35C6D01) // rpc_result
      w.long(reqMsgId)
      w.uint(UNKNOWN_ID)

      conn['_handleRawMessage'](Long.fromBits(1, 0x5F00_0000), 0, new TlBinaryReader(conn['_readerMap'], w.uint8View))

      await expect(promise.promise).rejects.toBeInstanceOf(TlUnknownObjectError)
      expect(reset).not.toHaveBeenCalled()
      expect(conn._session.pendingMessages.has(reqMsgId)).toBe(false)
      expect(conn._session.initConnectionCalled).toBe(true)

      await client.destroy()
    })
  })

  describe('authorization', () => {
    it('should not start the handshake while the socket is not open yet', async () => {
      const { client, conn } = await createConnection()

      Object.defineProperty(conn, 'isConnected', { get: () => false })
      const authBegin = vi.fn()
      conn.onAuthBegin.add(authBegin)
      conn._authorize()

      expect(conn._session.authorizationPending).toBe(false)
      expect(authBegin).not.toHaveBeenCalled()

      await client.destroy()
    })
  })

  describe('ping handling', () => {
    it('should handle pong to a ping that was sent before the connection became active', async () => {
      const { client, conn } = await createConnection()

      const idlePing = sendPing(conn)

      const def = new Deferred<unknown>()
      def.promise.catch(() => {})
      conn._session.pendingMessages.set(Long.fromNumber(1), {
        _: 'rpc',
        rpc: { method: 'help.getConfig', promise: def, data: new Uint8Array() },
      })
      conn._session.lastPingTime = performance.now() - 1_000_000
      conn['_flush']()

      const activePing = { msgId: conn._session.lastPingMsgId }
      expect(activePing.msgId.eq(idlePing.msgId)).toBe(false)
      expect(conn._session.pendingMessages.has(idlePing.msgId)).toBe(true)

      const warn = vi.spyOn(conn.log, 'warn')
      conn['_onPong']({ _: 'mt_pong', msgId: idlePing.msgId, pingId: idlePing.pingId })

      expect(warn).not.toHaveBeenCalled()
      expect(conn._session.pendingMessages.has(idlePing.msgId)).toBe(false)
      expect(conn._session.lastPingMsgId.eq(activePing.msgId)).toBe(true)

      await client.destroy()
    })

    it('should not keep pending pings across reconnects', async () => {
      const { client, conn } = await createConnection()

      const ping = sendPing(conn)
      conn.reset()

      expect(conn._session.pendingMessages.has(ping.msgId)).toBe(false)
      expect(conn._session.lastPingMsgId.isZero()).toBe(true)

      await client.destroy()
    })
  })

  describe('incoming msg_id validation', () => {
    function makeEmptyAck(): Uint8Array {
      const w = TlBinaryWriter.manual(12)
      w.uint(0x62D6B459) // mt_msgs_ack
      w.uint(0x1CB5C415) // vector
      w.uint(0)
      return w.uint8View
    }

    function sendAck(conn: SessionConnection & Record<string, any>, msgId: Long) {
      conn['_handleRawMessage'](msgId, 0, new TlBinaryReader(conn['_readerMap'], makeEmptyAck()))
    }

    it('should ignore messages older than 300s once server time is synced', async () => {
      const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(100_000)
      const { client, conn } = await createConnection()

      try {
        const serverTime = 1_700_000_000
        conn._session.updateTimeOffset(serverTime - 100, true)

        const handle = vi.spyOn(conn, '_handleMessage')
        const staleId = Long.fromBits(1, serverTime - 301, true)
        sendAck(conn, staleId)

        expect(handle).not.toHaveBeenCalled()
        expect(conn._session.recentIncomingMsgIds.has(staleId)).toBe(false)

        const validId = Long.fromBits(1, serverTime - 300, true)
        sendAck(conn, validId)

        expect(handle).toHaveBeenCalledOnce()
        expect(handle).toHaveBeenCalledWith(validId, expect.anything())
      } finally {
        nowSpy.mockRestore()
        await client.destroy()
      }
    })

    it('should sync time offset from the first packet when unsynced', async () => {
      const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(100_000)
      const { client, conn } = await createConnection()

      try {
        const serverTime = 1_700_000_000
        conn._session._timeOffset = serverTime + 3600 - 100
        conn._session._timeOffsetSynced = false

        const handle = vi.spyOn(conn, '_handleMessage')
        const firstId = Long.fromBits(1, serverTime, true)
        sendAck(conn, firstId)

        expect(handle).toHaveBeenCalledOnce()
        expect(conn._session._timeOffsetSynced).toBe(true)
        expect(conn._session.getServerTime()).toBe(serverTime)

        sendAck(conn, Long.fromBits(3, serverTime - 301, true))
        expect(handle).toHaveBeenCalledOnce()
      } finally {
        nowSpy.mockRestore()
        await client.destroy()
      }
    })

    it('should advance time offset on future server messages (e.g. after system sleep)', async () => {
      const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(100_000)
      const { client, conn } = await createConnection()

      try {
        const t0 = 1_700_000_000
        conn._session.updateTimeOffset(t0 - 100, true)

        const handle = vi.spyOn(conn, '_handleMessage')
        const afterSleepId = Long.fromBits(1, t0 + 90, true)
        sendAck(conn, afterSleepId)

        expect(handle).toHaveBeenCalledOnce()
        expect(conn._session.getServerTime()).toBe(t0 + 90)

        sendAck(conn, Long.fromBits(3, t0 - 211, true))
        expect(handle).toHaveBeenCalledOnce()
      } finally {
        nowSpy.mockRestore()
        await client.destroy()
      }
    })

    it('should validate outer container msg_id while allowing older inner messages', async () => {
      const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(100_000)
      const { client, conn } = await createConnection()

      try {
        const serverTime = 1_700_000_000
        conn._session.updateTimeOffset(serverTime - 100, true)

        const handle = vi.spyOn(conn, '_handleMessage')

        const makeContainer = (innerId: Long) => {
          const ack = makeEmptyAck()
          const w = TlBinaryWriter.manual(8 + 16 + ack.length)
          w.uint(0x73F1F8DC) // msg_container
          w.uint(1)
          w.long(innerId)
          w.uint(0)
          w.uint(ack.length)
          w.raw(ack)
          return w.uint8View
        }

        const staleInnerId = Long.fromBits(1, serverTime - 400, true)
        conn['_handleRawMessage'](
          Long.fromBits(3, serverTime - 301, true),
          0,
          new TlBinaryReader(conn['_readerMap'], makeContainer(staleInnerId)),
        )
        expect(handle).not.toHaveBeenCalled()

        conn['_handleRawMessage'](
          Long.fromBits(5, serverTime, true),
          0,
          new TlBinaryReader(conn['_readerMap'], makeContainer(staleInnerId)),
        )
        expect(handle).toHaveBeenCalledOnce()
        expect(handle).toHaveBeenCalledWith(staleInnerId, expect.anything())
      } finally {
        nowSpy.mockRestore()
        await client.destroy()
      }
    })
  })
})
