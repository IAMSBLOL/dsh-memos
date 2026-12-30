/**
 * @local/dsh-memos — Host 半边。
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

export function apply(ctx, config) {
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
        render(_args, value) {
          return [{ type: 'text', text: value.message }];
        },
      },
      async execute() {
        return { message: greeting };
      },
    }),
  );
}
