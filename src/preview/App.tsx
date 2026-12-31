import { useState, useSyncExternalStore } from 'react';
import { createPreviewHost } from './preview-host';
import type { PreviewCredentialSource } from './preview-host';
import './App.css';

/**
 * 本地 Vite 预览（`pnpm dev`）。用模拟宿主渲染真实的 client 插件：
 * 只包含 settings.section 设置页（对应 DSH 全局设置里的「MemOS 记忆」）。
 */
export default function App() {
  const [host] = useState(createPreviewHost);
  const ui = useSyncExternalStore(host.subscribeUi, host.getUiSnapshot, host.getUiSnapshot);
  const { Section, controls } = host;
  const zh = ui.language === 'zh';

  return (
    <div className="preview">
      <header className="preview__bar">
        <span className="preview__badge">Vite 本地预览 · 模拟宿主</span>
        <div className="preview__barActions">
          <button
            type="button"
            className="preview__lang"
            onClick={() => controls.setLanguage(zh ? 'en' : 'zh')}
          >
            {zh ? 'Switch to English' : '切换到中文'}
          </button>
        </div>
      </header>

      <main className="preview__panel preview__panel--settings">
        <div className="preview__hostBar">
          <span className="preview__hostTitle">模拟宿主状态</span>
          <div className="preview__hostControls">
            <label>
              <input
                type="checkbox"
                checked={ui.writable}
                onChange={(event) => controls.setConfigWritable(event.target.checked)}
              />
              配置可写
            </label>
            <label>
              <input
                type="checkbox"
                checked={ui.literalKey}
                onChange={(event) => controls.setLiteralKey(event.target.checked)}
              />
              字面 apiKey
            </label>
            <label>
              凭据：
              <select
                value={ui.credentialSource}
                onChange={(event) => controls.setCredentialSource(event.target.value as PreviewCredentialSource)}
              >
                <option value="unconfigured">未配置</option>
                <option value="stored">已保存（file）</option>
                <option value="environment">环境变量</option>
              </select>
            </label>
            <button
              type="button"
              className="preview__lang"
              onClick={() => controls.simulateExternalChange()}
            >
              模拟外部修改配置
            </button>
          </div>
          <p className="preview__hostHint">
            这些开关只改模拟宿主：切到只读、写入字面 apiKey、伪造外部修改后再点保存，可验证冲突与只读提示。
          </p>
        </div>
        <div className="preview__settingsCard">
          <Section />
        </div>
      </main>
    </div>
  );
}
