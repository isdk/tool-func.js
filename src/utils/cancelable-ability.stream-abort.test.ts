import {describe, expect, it, vi as jest} from 'vitest'

import {AbortError} from '@isdk/common-error'

import {CancelableAbility, makeToolFuncCancelable, TaskPromise} from './cancelable-ability'

/**
 * a task that is over as soon as it answered: what is left to run is the stream it returned
 */
interface StreamTask extends CancelableAbility {}
class StreamTask {
  run(params: any) {
    return this.runAsyncCancelableTask(params, async (params: any) => {
      const limit = params?.limit ?? 1000
      let n = 0
      return new ReadableStream<number>({
        pull(controller) {
          if (n < limit) {controller.enqueue(++n)} else {controller.close()}
        },
      })
    })
  }
}

makeToolFuncCancelable(StreamTask)

function aStreamTask() {
  return new StreamTask() as any
}

describe('aborting a task by its stream', () => {
  it('stops the stream when a signal passed as params.signal is aborted', async () => {
    const tool = aStreamTask()
    const ext = new AbortController()
    const taskPromise = tool.run({signal: ext.signal}) as TaskPromise<ReadableStream<number>>
    const stream = await taskPromise
    const reader = stream.getReader()

    expect(await reader.read()).toEqual({done: false, value: 1})

    ext.abort('external abort mid stream')

    const err = await reader.read().then(() => undefined, (e: any) => e)
    expect(err).toBeInstanceOf(AbortError)
    expect(err.message).toMatch(/external abort mid stream/)
  })

  it('stops the stream when the AbortController passed as params.aborter is aborted', async () => {
    const tool = aStreamTask()
    const ext = new AbortController()
    const taskPromise = tool.run({aborter: ext}) as TaskPromise<ReadableStream<number>>
    const stream = await taskPromise
    const reader = stream.getReader()

    expect(await reader.read()).toEqual({done: false, value: 1})

    ext.abort()

    const err = await reader.read().then(() => undefined, (e: any) => e)
    expect(err).toHaveProperty('name', 'AbortError')
  })

  it('stops the stream when the task itself is aborted', async () => {
    const tool = aStreamTask()
    const taskPromise = tool.run({}) as TaskPromise<ReadableStream<number>>
    const stream = await taskPromise
    const reader = stream.getReader()

    expect(await reader.read()).toEqual({done: false, value: 1})

    taskPromise.task!.abort('by the tool')

    const err = await reader.read().then(() => undefined, (e: any) => e)
    expect(err).toHaveProperty('name', 'AbortError')
    expect(err).toHaveProperty('data.what', 'by the tool')
  })

  it('still removes the listeners of the signal when the stream is over', async () => {
    const tool = aStreamTask()
    const ext = new AbortController()
    const addSpy = jest.spyOn(ext.signal, 'addEventListener')
    const removeSpy = jest.spyOn(ext.signal, 'removeEventListener')

    const stream = await (tool.run({signal: ext.signal, limit: 2}) as TaskPromise<ReadableStream<number>>)
    const reader = stream.getReader()
    await reader.read()
    await reader.read()
    await expect(reader.read()).resolves.toMatchObject({done: true})

    expect(addSpy).toHaveBeenCalled()
    expect(removeSpy).toHaveBeenCalledTimes(addSpy.mock.calls.length)
  })
})
