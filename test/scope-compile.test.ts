// @vitest-environment node
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { funcWithMeta, funcGetMeta } from '../src/func-meta'
import { ToolFunc } from '../src/tool-func'

/**
 * Compilation of a `func` against a declared `scope`: what survives the round-trip through the
 * function's source text, and what must not silently break.
 */
describe('toolFunc scope compilation', () => {
  let warnSpy: any

  const warnings = () => warnSpy.mock.calls.map((c: any[]) => String(c[0]))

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

  describe('the scope.this contract', () => {
    // `func` is a public member (BaseFunc.func), so callers may invoke it directly. The compiled
    // func must keep honouring `scope.this` however it is reached — the price of not having to
    // re-bind at every call site.
    it('binds `this` for a direct tool.func() call as well as for runSync()', () => {
      const tool = new ToolFunc({
        name: 'compatDirect',
        scope: { this: { tag: 'scope-this' } },
        func: function directCall(this: any) {
          return this.tag
        },
      })

      expect(tool.runSync()).toBe('scope-this')
      expect((tool as any).func()).toBe('scope-this')
    })

    it('keeps the name and the arity of a func the scope binds `this` into', () => {
      const tool = new ToolFunc({
        name: 'compatName',
        scope: { this: { tag: 'T' } },
        func: function namedTool(a: number, b: number) {
          return a + b
        },
      })

      expect(tool.func!.name).toBe('namedTool')
      expect(tool.func!.length).toBe(2)
      expect(tool.runWithPosSync(1, 2)).toBe(3)
    })
  })

  describe('the exported source is the record that travels', () => {
    it('exports the func source instead of the native code of a bound func', () => {
      const tool = new ToolFunc({
        name: 'exportSource',
        scope: { this: { tag: 'A' }, free: 5 },
        func: 'function exportSource() { return this.tag + free }',
      })

      const exported = tool.toObject()
      expect(typeof exported.func).toBe('string')
      expect(exported.func).toContain('this.tag')
      expect(exported.func).not.toContain('[native code]')
    })

    it('round-trips a scope.this tool through toObject() and register()', () => {
      const tool = new ToolFunc({
        name: 'roundTrip',
        scope: { this: { tag: 'A' } },
        func: 'function roundTrip() { return this.tag }',
      })

      const exported = tool.toObject()
      const reloaded: any = ToolFunc.register('reloaded', {
        ...exported,
        name: 'reloaded',
        scope: { this: { tag: 'B' } },
      })

      expect(reloaded.runSync()).toBe('B')
    })

    it('recompiles a previously compiled func from its recorded source, not from [native code]', () => {
      const source: any = new ToolFunc({
        name: 'markSrc',
        scope: { this: { tag: 'A' } },
        func: 'function markSrc() { return this.tag }',
      })

      const clone = new ToolFunc({
        name: 'markClone',
        scope: { this: { tag: 'B' } },
        func: source.func as any,
      })

      expect(clone.runSync()).toBe('B')
    })
  })

  describe('metadata of a function value', () => {
    it('keeps the FuncMetaSymbol metadata when the scope recompiles the func', () => {
      const impl: any = funcWithMeta((x: number) => x + 1, { tag: 'keep-me' })
      const tool = new ToolFunc({ name: 'metaScope', scope: { free: 1 }, func: impl })

      expect(funcGetMeta(tool.func)).toEqual({ tag: 'keep-me' })
      expect(tool.runSync(1)).toBe(2)
    })
  })

  describe('a scope that cannot bind everything it declares', () => {
    it('says so when the scope is not a plain object', () => {
      class Ctx {
        svc = { n: 1 }
        get lazy() {
          return 'live'
        }
      }

      const tool = new ToolFunc({ name: 'nonPlainScope', scope: new Ctx() as any, func: '() => svc.n' })

      expect(warnings().some((m: string) => /plain object/.test(m))).toBe(true)
      expect(tool.runSync()).toBe(1)
    })

    it('names the scope keys that are not bindable', () => {
      const scope: any = { good: 1 }
      Object.defineProperty(scope, 'hidden', { value: 2, enumerable: false })

      const tool = new ToolFunc({ name: 'hiddenScopeKeys', scope, func: '() => good' })

      expect(warnings().some((m: string) => /hidden/.test(m))).toBe(true)
      expect(tool.runSync()).toBe(1)
    })

    it('keeps the func as it is, and says so, when a scope key is not an identifier', () => {
      const factor = 2
      const impl = (x: number) => x * factor

      const tool = new ToolFunc({ name: 'badKeyScope', scope: { 'bad-key': 1 } as any, func: impl })

      expect(warnings().some((m: string) => /bad-key/.test(m))).toBe(true)
      expect(tool.func).toBe(impl)
      expect(tool.runSync(3)).toBe(6)
    })

    it('says so when the func itself has no compilable source', () => {
      const host = {
        method() {
          return 'ok'
        },
      }
      const impl = host.method

      const tool = new ToolFunc({ name: 'shorthandScope', scope: { free: 1 }, func: impl })

      expect(warnings().some((m: string) => /compilable/.test(m))).toBe(true)
      expect(tool.func).toBe(impl)
      expect(tool.runSync()).toBe('ok')
    })
  })

  describe('registration must not touch the caller objects', () => {
    it('does not merge the second scope into the first one in place', () => {
      const scopeA: any = { x: 1 }
      const scopeB: any = { x: 99, y: 2 }

      const tool: any = ToolFunc.register(
        { name: 'noMutate', scope: scopeA, func: '() => x + y' },
        { scope: scopeB } as any,
      )

      expect(scopeA.y).toBeUndefined()
      expect(scopeB.x).toBe(99)
      expect(tool.scope).not.toBe(scopeA)
      expect(tool.scope).not.toBe(scopeB)
      expect(tool.runSync()).toBe(3)
    })

    it('keeps the scope by reference when only one side declares it', () => {
      const scope: any = { x: 5 }

      const tool: any = ToolFunc.register({ name: 'keepRef', scope, func: '() => x' })

      expect(tool.scope).toBe(scope)
      expect(tool.runSync()).toBe(5)
    })
  })
})
