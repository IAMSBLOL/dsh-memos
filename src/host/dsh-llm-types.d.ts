/**
 * Compile-time declaration of the plugin-owned recall message source kind on
 * the DSH 0.4 public types entry point. DSH 0.4 accepts map entries declared on
 * `@deepseek-ai/dsh-llm/types`, not on the package root. This ambient module is
 * erased at build time; the plugin never imports it at runtime.
 */
declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    'plugin:memos-cloud': { kind: 'plugin:memos-cloud'; form: 'recall' }
  }
}
