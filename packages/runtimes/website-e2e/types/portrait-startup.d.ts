interface PortraitStartup {
  intentAt: number | null;
  motionReadyAt: number | null;
  canvasVisibleAt: number | null;
  canvasOpaqueAt: number | null;
  finishedAt: number;
  longTasksSupported: boolean;
  longTasks: { startTime: number; duration: number }[];
  framesBeforeReady: number;
  posterHiddenBeforeReady: boolean;
  resources: { name: string; startTime: number; duration: number; transferSize: number }[];
  environment: {
    userAgent: string;
    hardwareConcurrency: number;
    devicePixelRatio: number;
    viewport: { width: number; height: number };
    canvas: { width: number; height: number };
    webglRenderer: string | null;
  };
}

interface Window {
  portraitStartupProbe?: { finish: () => PortraitStartup };
}
