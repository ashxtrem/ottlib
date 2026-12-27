import type { CliRuntime, JsonObject } from './cliSupport.js';
import { ProviderError } from './RecommendationProvider.js';

/** Native-process substitute for colocated protocol tests. No CLI installation, login or network. */
export interface Invocation {
  args: string[];
  messages: JsonObject[];
  interrupt?: JsonObject;
  closed: boolean;
  ended: boolean;
}

type Packet = string | JsonObject;
export type Script = (call: Invocation) => Iterable<Packet> | AsyncIterable<Packet>;

export function fakeCli(version: string, script: Script, includedOnly = false) {
  const calls: Invocation[] = [];
  const runtime: CliRuntime = {
    discover: async () => '/fake/cli',
    includedOnly: () => includedOnly,
    open: async (_id, _file, args, signal) => {
      if (signal.aborted) throw new ProviderError('cancelled');
      const call: Invocation = { args, messages: [], closed: false, ended: false };
      calls.push(call);
      async function* output() {
        const packets = args[0] === '--version' ? [version] : script(call);
        for await (const packet of packets) {
          if (signal.aborted) throw new ProviderError('cancelled');
          yield typeof packet === 'string' ? packet : JSON.stringify(packet);
        }
      }
      return {
        cwd: '/empty', lines: output(),
        write(data) { call.messages.push(JSON.parse(data)); },
        end() { call.ended = true; },
        interruptWith(data) { call.interrupt = data && JSON.parse(data); },
        async close() { call.closed = true; }
      };
    }
  };
  return { calls, runtime };
}

export async function collect(stream: AsyncIterable<string>) {
  const fragments: string[] = [];
  for await (const piece of stream) fragments.push(piece);
  return fragments;
}

export const input = { prompt: 'private viewer request\n& $("viewer")', model: null, effort: null };
export const signal = new AbortController().signal;
