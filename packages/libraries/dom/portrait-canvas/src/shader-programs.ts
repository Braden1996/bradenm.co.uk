/** A program's two shaders, and the names of anything the first hands back instead of drawing. */
export interface ProgramSource {
  readonly vertex: string;
  readonly fragment: string;
  readonly returns?: readonly string[];
}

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
  | "INTERLEAVED_ATTRIBS"
  | "transformFeedbackVaryings"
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

function startProgram(gl: ProgramContext, source: ProgramSource) {
  const vertex = gl.createShader(gl.VERTEX_SHADER);
  const fragment = gl.createShader(gl.FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.deleteProgram(program);
    return undefined;
  }
  gl.shaderSource(vertex, source.vertex);
  gl.shaderSource(fragment, source.fragment);
  gl.compileShader(vertex);
  gl.compileShader(fragment);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  if (source.returns) gl.transformFeedbackVaryings(program, [...source.returns], gl.INTERLEAVED_ATTRIBS);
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

/** Compiles every program without holding the page up, or returns nothing if any of them fails. */
export async function compilePrograms(
  gl: ProgramContext,
  sources: readonly ProgramSource[],
  signal?: AbortSignal,
): Promise<WebGLProgram[] | undefined> {
  const parallel: ParallelCompile | null = gl.getExtension("KHR_parallel_shader_compile");
  const programs: PendingProgram[] = [];
  let ready = false;
  try {
    const start = (source: ProgramSource) => {
      if (signal?.aborted || gl.isContextLost()) return false;
      const pending = startProgram(gl, source);
      if (pending) programs.push(pending);
      return pending !== undefined;
    };
    // Drivers with parallel compilation get the entire batch before polling.
    // Other drivers may compile synchronously, so split setup into tasks.
    const started = parallel ? sources.every((source) => start(source)) : await everyInTurn(sources, start);
    if (!started) return undefined;
    ready = await completePrograms(gl, programs, parallel, signal);
    return ready ? programs.map(({ program }) => program) : undefined;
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
