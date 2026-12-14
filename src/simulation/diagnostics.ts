export interface DiagnosticReport {
  timestamp: string;
  fps: number;
  frameDeltaMs: number;
  frameCount: number;
  uptimeSeconds: number;
  triggerReason: string;
  memory: {
    geometries: number;
    textures: number;
  };
  render: {
    calls: number;
    triangles: number;
    points: number;
    lines: number;
    frame: number;
  };
  simulation: {
    jetsTotal: number;
    jetsAlive: number;
    jetsWrecked: number;
    tracersCount: number;
    missilesCount: number;
    flaresCount: number;
    explosionsCount: number;
    shockwavesCount: number;
  };
  projectileMeshPool: {
    tracerMeshes: number;
    missileMeshes: number;
    flareMeshes: number;
    shockwaveMeshes: number;
  };
  jetsDetail: {
    id: string;
    team: string;
    role: string;
    isWrecked: boolean;
    isDestroyed: boolean;
    targetId: string | null;
    altitude: number;
    speed: number;
  }[];
}
