// @vitest-environment node
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { ToolFunc } from '../src/tool-func'

/**
 * `scopeBind` decides *when* the scope is read: `'snapshot'` (the default) binds the scope's values
 * while the func is compiled, `'live'` resolves them against the scope object on every call.
 */
describe('toolFunc scopeBind', () => {
  let warnSpy: any

  beforeEach(() => {
    for (const n of Object.keys(ToolFunc.items)) {
      ToolFunc.unregister(n, { force: true })
    }
    for (const a of Object.keys(ToolFunc.aliases)) {
      delete ToolFunc.aliases[a]
    }
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
  })

  describe('the option itself', () => {
    it('defaults to snapshot and is left out of the exported record', () => {
      const tool = new ToolFunc({ name: 'bindDefault', scope: { v: 1 }, func: '() => v' })

      expect(tool.scopeBind).toBe('snapshot')
      expect(tool.toObject()).not.toHaveProperty('scopeBind')
    })

    it('travels with the exported record when it is not the default', () => {
      const tool = new ToolFunc({
        name: 'bindExport',
        scope: { v: 1 },
        scopeBind: 'live',
        func: '() => v',
      })

      expect(tool.toObject()).toHaveProperty('scopeBind', 'live')
    })

    it('rejects anything else', () => {
      expect(
        () => new ToolFunc({ name: 'bindInvalid', scope: { v: 1 }, scopeBind: 'deep' as any, func: '() => v' }),
      ).toThrow(/scopeBind of "bindInvalid" must be 'snapshot' or 'live'/)
    })
  })

  describe('snapshot (the default, unchanged)', () => {
    it('keeps the values the func was compiled with', () => {
      const scope: any = { repo: { v: 1 } }
      const tool = new ToolFunc({ name: 'snapLate', scope, func: '() => repo.v' })

      scope.repo = { v: 3 }

      expect(tool.runSync()).toBe(1)
    })
  })

  describe('live', () => {
    it('reads the scope on every call', () => {
      const scope: any = { repo: { v: 1 } }
      const tool = new ToolFunc({
        name: 'liveLate',
        scope,
        scopeBind: 'live',
        func: '() => repo.v',
      })

      expect(tool.runSync()).toBe(1)
      scope.repo = { v: 3 }
      expect(tool.runSync()).toBe(3)
    })

    it('swaps the context under scope.ctx without recompiling', () => {
      const scope: any = { ctx: { read: () => 'first' } }
      const tool = new ToolFunc({
        name: 'liveCtx',
        scope,
        scopeBind: 'live',
        func: '() => ctx.read()',
      })
      const compiled = tool.func

      expect(tool.runSync()).toBe('first')
      scope.ctx = { read: () => 'second' }
      expect(tool.runSync()).toBe('second')
      expect(tool.func).toBe(compiled)
    })

    it('binds the usable keys even when another key is not an identifier', () => {
      const tool = new ToolFunc({
        name: 'liveBadKey',
        scope: { 'bad-key': 1, 'good': 7 } as any,
        scopeBind: 'live',
        func: '() => good',
      })

      expect(tool.runSync()).toBe(7)
    })

    it('leaves the globals it does not declare alone', () => {
      const tool = new ToolFunc({
        name: 'liveGlobals',
        scope: { toString: 'scoped', v: 1 },
        scopeBind: 'live',
        func: '() => [typeof Math, toString]',
      })

      expect(tool.runSync()).toEqual(['object', 'scoped'])
    })

    it('does not reach through the prototype of a scope that has one', () => {
      const scope: any = Object.create({ inherited: 'from-proto' })
      scope.own = 'own'

      const tool = new ToolFunc({
        name: 'liveProtoScope',
        scope,
        scopeBind: 'live',
        func: '() => [own, typeof inherited]',
      })

      expect(tool.runSync()).toEqual(['own', 'undefined'])
      expect(warnSpy.mock.calls.some((c: any[]) => /plain object/.test(String(c[0])))).toBe(true)
    })

    it('binds `this` for a direct tool.func() call as well', () => {
      const tool = new ToolFunc({
        name: 'liveThis',
        scope: { this: { tag: 'T' } },
        scopeBind: 'live',
        func: 'function liveThis() { return this.tag }',
      })

      expect((tool as any).func()).toBe('T')
      expect(tool.func!.name).toBe('liveThis')
    })

    it('survives a copy through assign()', () => {
      const source: any = new ToolFunc({
        name: 'liveMode',
        scope: { v: 1 },
        scopeBind: 'live',
        func: '() => v',
      })
      const copy: any = new ToolFunc({ name: 'liveCopy' })

      copy.assign(source)
      copy.scope.v = 9

      expect(copy.scopeBind).toBe('live')
      expect(copy.runSync()).toBe(9)
    })
  })

  describe('recompiling when the compile-time inputs change', () => {
    it('rebinds a func when a new scope object is assigned', () => {
      const tool: any = new ToolFunc({ name: 'setScope', scope: { free: 1 }, func: '() => free' })

      expect(tool.runSync()).toBe(1)
      tool.scope = { free: 2 }
      expect(tool.runSync()).toBe(2)
    })

    it('leaves the func alone when the very same scope object is assigned again', () => {
      const scope: any = { free: 1 }
      const tool: any = new ToolFunc({ name: 'sameScope', scope, func: '() => free' })
      const compiled = tool.func

      tool.scope = scope

      expect(tool.func).toBe(compiled)
    })

    it('recompiles for a scope that arrives after the func was kept for its closure', () => {
      const factor = 3
      const tool: any = new ToolFunc({ name: 'lateScope', func: (x: number) => x * factor })

      expect(tool.runSync(2)).toBe(6)

      tool.scope = { other: 1 }

      expect(warnSpy.mock.calls.some((c: any[]) => /closure/.test(String(c[0])))).toBe(true)
      expect(() => tool.runSync(2)).toThrow(/factor is not defined/)
    })

    it('switching the mode recompiles the func', () => {
      const scope: any = { v: 1 }
      const tool: any = new ToolFunc({ name: 'modeSwitch', scope, func: '() => v' })

      scope.v = 2
      expect(tool.runSync()).toBe(1)

      tool.scopeBind = 'live'

      expect(tool.runSync()).toBe(2)
    })
  })
})
