import {
  BLOCK_FRAGMENT_SHADER,
  BLOCK_VERTEX_SHADER,
  COMPOSITE_FRAGMENT_SHADER,
  LUMA_FRAGMENT_SHADER,
  NORMALIZED_PARTICLE_FRAGMENT_SHADER,
  NORMALIZE_FRAGMENT_SHADER,
  PARTICLE_FRAGMENT_SHADER,
  PARTICLE_VERTEX_SHADER,
  PHYSICS_FRAGMENT_SHADER,
  VERTEX_SHADER,
} from "./typogravure-shaders";

interface PendingProgram {
  program: WebGLProgram;
  shaders: WebGLShader[];
}
interface ParallelCompile {
  COMPLETION_STATUS_KHR: number;
}
type ProgramContext = Pick<
  WebGL2RenderingContext,
  | "VERTEX_SHADER"
  | "FRAGMENT_SHADER"
  | "LINK_STATUS"
  | "isContextLost"
  | "shaderSource"
  | "compileShader"
  | "attachShader"
  | "detachShader"
  | "linkProgram"
  | "getProgramParameter"
  | "deleteProgram"
  | "deleteShader"
> & {
  // Keep allocation failure explicit even when a DOM declaration omits null.
  createShader: (type: number) => WebGLShader | null;
  createProgram: () => WebGLProgram | null;
  getExtension: (name: "KHR_parallel_shader_compile") => ParallelCompile | null;
};

const yieldInitialization = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

/** Gives pending input and paint a chance before each step, and stops at the first that fails. */
async function everyInTurn<T>(items: readonly T[], step: (item: T) => boolean): Promise<boolean> {
  const [first, ...rest] = items;
  if (first === undefined) return true;
  await yieldInitialization();
  return step(first) && everyInTurn(rest, step);
}

function startProgram(gl: ProgramContext, vertexSource: string, fragmentSource: string) {
  const vertex = gl.createShader(gl.VERTEX_SHADER);
  const fragment = gl.createShader(gl.FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.deleteProgram(program);
    return undefined;
  }
  gl.shaderSource(vertex, vertexSource);
  gl.shaderSource(fragment, fragmentSource);
  gl.compileShader(vertex);
  gl.compileShader(fragment);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  return { program, shaders: [vertex, fragment] };
}

async function completePrograms(
  gl: ProgramContext,
  programs: PendingProgram[],
  parallel: ParallelCompile | null,
  signal?: AbortSignal,
) {
  if (parallel) {
    const poll = (): Promise<void> => {
      if (
        signal?.aborted ||
        gl.isContextLost() ||
        programs.every(({ program }) => gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR))
      )
        return Promise.resolve();
      return new Promise<void>((resolve) => {
        setTimeout(resolve, 16);
      }).then(poll);
    };
    await poll();
  }
  const linked = ({ program }: PendingProgram) =>
    !signal?.aborted && !gl.isContextLost() && Boolean(gl.getProgramParameter(program, gl.LINK_STATUS));
  // Without completion polling, LINK_STATUS can block the main thread, so check one program per task.
  return parallel ? programs.every((pending) => linked(pending)) : everyInTurn(programs, linked);
}

export async function createPortraitPrograms(gl: ProgramContext, signal?: AbortSignal) {
  const parallel: ParallelCompile | null = gl.getExtension("KHR_parallel_shader_compile");
  const sources = [
    [VERTEX_SHADER, LUMA_FRAGMENT_SHADER],
    [PARTICLE_VERTEX_SHADER, PARTICLE_FRAGMENT_SHADER],
    [VERTEX_SHADER, COMPOSITE_FRAGMENT_SHADER],
    [VERTEX_SHADER, PHYSICS_FRAGMENT_SHADER],
    [BLOCK_VERTEX_SHADER, BLOCK_FRAGMENT_SHADER],
    [PARTICLE_VERTEX_SHADER, NORMALIZED_PARTICLE_FRAGMENT_SHADER],
    [VERTEX_SHADER, NORMALIZE_FRAGMENT_SHADER],
  ] as const;
  const programs: PendingProgram[] = [];
  let ready = false;
  try {
    const start = ([vertex, fragment]: (typeof sources)[number]) => {
      if (signal?.aborted || gl.isContextLost()) return false;
      const pending = startProgram(gl, vertex, fragment);
      if (pending) programs.push(pending);
      return pending !== undefined;
    };
    // Drivers with parallel compilation get the entire batch before polling.
    // Other drivers may compile synchronously, so split setup into tasks.
    const started = parallel ? sources.every((source) => start(source)) : await everyInTurn(sources, start);
    if (!started) return undefined;
    ready = await completePrograms(gl, programs, parallel, signal);
    return ready ? programs : undefined;
  } finally {
    for (const { program, shaders } of programs) {
      for (const shader of shaders) {
        gl.detachShader(program, shader);
        gl.deleteShader(shader);
      }
      if (!ready) gl.deleteProgram(program);
    }
  }
}
