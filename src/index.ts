/**
 * @local/dsh-memos — Host 半边（TypeScript 源码，`pnpm build` 编译到 dist/index.js）。
 *
 * 演示三件事：
 * 1. 用原生 Schemastery 声明配置，由 Loader 校验并填入默认值；
 * 2. 在 apply 里通过 ctx.effect 注册资源，插件卸载时自动清理；
 * 3. 向 Agent 注册一个带输出结构与文本渲染的工具。
 */
import z from '@deepseek-ai/schemastery';

export const name = 'dsh-memos';
export const inject = ['tools'];

export const Config = z.object({
  greeting: z
    .string()
    .description('Text returned by the memos_ping tool.')
    .default('Memos is ready.'),
});

/** 插件配置，与 Config schema 的输出一致。 */
export interface MemosConfig {
  greeting: string;
}

/** `memos_ping` 工具的返回值。 */
export interface MemosPingResult {
  message: string;
}

/** 工具渲染出的内容块；模板只用到文本块。 */
export interface MemosTextBlock {
  type: 'text';
  text: string;
}

/**
 * `memos_ping` 的完整定义，字段与 DSH `tools.register` 的 ToolDefinition 对齐。
 * 将来接真实备忘录数据时，在这里扩展 parameters、output.schema 和 execute。
 */
export interface MemosPingTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output: {
    schema: Record<string, unknown>;
    render(args: Record<string, never>, value: MemosPingResult): MemosTextBlock[];
  };
  execute(args: Record<string, never>): Promise<MemosPingResult>;
}

/**
 * apply 需要的最小 Host 能力。真实 DSH Context 是它的超集；
 * 只声明用到的服务，模板就不必引入整套 DSH Host 类型。
 */
export interface MemosHostContext {
  effect(setup: () => () => void): void;
  tools: {
    register(tool: MemosPingTool): () => void;
  };
}

export function apply(ctx: MemosHostContext, config: MemosConfig): void {
  const greeting = config.greeting;

  ctx.effect(() =>
    ctx.tools.register({
      name: 'memos_ping',
      description:
        'Return the greeting configured for the dsh-memos plugin. Use it to confirm the plugin is loaded.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            message: {
              type: 'string',
              description: 'The configured greeting.',
            },
          },
          required: ['message'],
          additionalProperties: false,
        },
        render(_args, value): MemosTextBlock[] {
          return [{ type: 'text', text: value.message }];
        },
      },
      async execute(): Promise<MemosPingResult> {
        return { message: greeting };
      },
    }),
  );
}
