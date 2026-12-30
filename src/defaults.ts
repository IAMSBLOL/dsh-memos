/**
 * Host 与 Web 半边共享的默认值。
 *
 * 这里只放纯常量：Web 半边可以安全地导入它，而不会把 config.ts 里的
 * Schemastery 带进浏览器包。
 */
export const DEFAULT_API_KEY_ENV = 'MEMOS_API_KEY'
export const DEFAULT_BASE_URL = 'https://memos.memtensor.cn/api/openmem/v1'
export const DEFAULT_USER_ID = 'deepseek-harness-user'
