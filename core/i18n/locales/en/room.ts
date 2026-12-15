export const room = {
  historyErrors: {
    invalidChunk: 'Invalid replay chunk: missing ticks frame map',
    invalidTargetTick: 'Invalid target tick',
    emptyChunk: 'Replay chunk #{{base}} contains no valid frame data',
    missingBaseFrame: 'Replay chunk #{{base}} is missing its base frame (first valid frame #{{firstTick}}); cannot reconstruct diff state',
    outOfRange: 'Target tick #{{target}} is outside replay chunk #{{base}} range (#{{firstTick}} ~ #{{lastTick}})',
    missingFrame: 'Replay chunk #{{base}} is missing tick #{{tick}}; cannot continuously reconstruct to #{{target}}',
    unknownRoom: 'Unknown Room',
    futureTick: 'Target tick #{{target}} has not arrived yet (current ~#{{nowTick}}); latest replayable tick is #{{latestComplete}}.',
    writingChunk: 'Chunk #{{base}} is still being recorded; latest complete replay is available up to #{{latestComplete}}.',
    expiredRetention: 'Room {{room}} tick #{{target}} exceeded the ~19-day ({{retention}} tick) retention window and has expired.',
    notFound: 'No history found for room {{room}} in chunk #{{base}}: the room may have been inactive or the chunk is unavailable. Try ±100 ticks.',
  },
  renderer: {
    webglError: 'WebGL renderer error',
  },
  safeModeDuration: {
    hoursMinutes: '{{hours}}h {{minutes}}m',
    minutesSeconds: '{{minutes}}m {{seconds}}s',
    seconds: '{{seconds}}s',
  },
} as const;
