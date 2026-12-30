import { getQuickJS } from 'quickjs-emscripten'

// The guest gets JSON only, with no DOM, host functions or module loader.
self.onmessage = async ({ data }) => {
  const module = await getQuickJS()
  const vm = module.newContext()
  vm.runtime.setMemoryLimit(4 * 1024 * 1024)
  vm.runtime.setMaxStackSize(128 * 1024)
  const until = performance.now() + 80
  vm.runtime.setInterruptHandler(() => performance.now() > until)
  try {
    const source =
      'JSON.stringify((function(event,state){"use strict";' +
      data.script +
      '\n})(' +
      JSON.stringify(data.event) +
      ',' +
      JSON.stringify({ value: data.value }) +
      ')).slice(0,8193)'
    const result = vm.evalCode(source)
    if (result.error) {
      result.error.dispose()
      throw Error()
    }
    const value = vm.getString(result.value)
    result.value.dispose()
    if (value.length > 8192) throw Error()
    const output = JSON.parse(value)
    if (
      !Number.isSafeInteger(output.value) ||
      Math.abs(output.value) > 1000000 ||
      typeof output.text !== 'string' ||
      output.text.length > 240 ||
      !Array.isArray(output.lines) ||
      output.lines.length > 100 ||
      output.lines.some(
        (line: unknown) =>
          !Array.isArray(line) ||
          line.length !== 4 ||
          line.some((n) => !Number.isFinite(n) || n < 0 || n > 320)
      )
    )
      throw Error()
    self.postMessage({ text: output.text, value: output.value, lines: output.lines })
  } catch {
    self.postMessage(null)
  } finally {
    vm.dispose()
  }
}
