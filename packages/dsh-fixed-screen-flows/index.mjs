import { defineTool } from '@deepseek-ai/dsh-tools';
import { compileFlow, loadFlows, validateFlow } from './src/engine.mjs';

export const name = 'fixed-screen-flows';
export const inject = ['tools'];

export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'screen_flow',
    description: 'List fixed virtual-screen flows, compile one deterministic cua_run_code program, or get a compact scheduled-task recipe. Compiled programs keep screenshots on disk instead of returning image tokens; mutating flows require confirm=true.',
    parameters: {
      action: { type: 'string', required: true, enum: ['list', 'program', 'schedule'], description: 'list flows, compile a program, or return a scheduled-task recipe.' },
      name: { type: 'string', description: 'Flow name for action=program.' },
      definition: { type: 'json', description: 'Optional ad-hoc flow object {description, mutating, steps, defaults?, inputs?}; overrides name lookup.' },
      inputs: { type: 'json', description: 'Values for {{placeholders}} in the flow.' },
      confirm: { type: 'boolean', description: 'Must be true to compile a flow containing click, typeText, or pressKey.' },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: value?.program || JSON.stringify(value) }],
    },
    async execute(args) {
      const flows = await loadFlows();
      if (args.action === 'list') {
        return Object.fromEntries(Object.entries(flows).map(([key, flow]) => [key, {
          description: flow.description, steps: flow.steps.length, mutating: flow.mutating === true,
          inputs: Object.keys(flow.inputs || {}),
        }]));
      }
      if (args.action === 'schedule') {
        if (!args.name) throw new Error('action=schedule 需要 name');
        return {
          title: `固定虚拟屏流程：${args.name}`,
          target: 'new',
          prompt: `调用 screen_flow(action="program", name="${args.name}", inputs={...}${args.confirm ? ', confirm=true' : ''})，把返回的 program 原样交给 cua_run_code 执行。只根据最终 inspect 回执报告结果：ok=true 才算执行完成；错误或没有回执时如实报告原因。不要 activate 其他应用，不要重跑已经成功的写入步骤。`,
        };
      }
      let flow, flowName;
      if (args.definition) {
        flowName = args.name || 'custom';
        flow = args.definition;
      } else {
        if (!args.name) throw new Error('action=program 需要 name 或 definition');
        flow = flows[args.name];
        if (!flow) throw new Error(`未知流程：${args.name}`);
        flowName = args.name;
      }
      validateFlow(flowName, flow);
      const result = compileFlow(flowName, flow, args.inputs || {}, { confirm: args.confirm === true });
      return JSON.parse(JSON.stringify(result));
    },
  }));
}
