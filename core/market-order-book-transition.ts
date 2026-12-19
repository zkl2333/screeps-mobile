export const ORDER_BOOK_DISMISS_FALLBACK_MS = 450;

export interface ResourceDetailNavTarget {
  resourceType: string;
  shard: string;
}

export interface OrderBookModalTransitionState {
  /** Last valid resource kept mounted while exit animation finishes. */
  retained: ResourceDetailNavTarget | null;
  /** Resource detail route queued to open once the modal finishes dismissing. */
  pendingNavigation: ResourceDetailNavTarget | null;
  /** Monotonic sequence guarding fallback timers against stale callbacks. */
  dismissSeq: number;
}

export function createOrderBookModalTransitionState(): OrderBookModalTransitionState {
  return {
    retained: null,
    pendingNavigation: null,
    dismissSeq: 0,
  };
}

/**
 * Synchronize transition state with incoming modal props.
 * On non-iOS platforms where `<Modal onDismiss>` is not reliably emitted,
 * release retained content immediately when hidden.
 */
export function syncOrderBookModalProps(
  state: OrderBookModalTransitionState,
  params: {
    visible: boolean;
    resourceType: string | null;
    shard: string;
    platform: string;
  },
): OrderBookModalTransitionState {
  if (params.visible && params.resourceType) {
    return {
      retained: {resourceType: params.resourceType, shard: params.shard},
      pendingNavigation: null,
      dismissSeq: state.dismissSeq + 1,
    };
  }

  if (params.platform !== 'ios' && !params.visible) {
    return {
      retained: null,
      pendingNavigation: null,
      dismissSeq: state.dismissSeq + 1,
    };
  }

  return state;
}

/**
 * Queue navigation to `/resource/[type]` after closing the order-book modal.
 */
export function queueOrderBookDetailNavigation(
  state: OrderBookModalTransitionState,
  target: ResourceDetailNavTarget,
  platform: string,
): {
  nextState: OrderBookModalTransitionState;
  mode: 'wait_dismiss' | 'immediate_after_close';
  dismissSeq: number;
} {
  const cleanTarget: ResourceDetailNavTarget = {
    resourceType: target.resourceType,
    shard: target.shard,
  };
  const nextSeq = state.dismissSeq + 1;

  if (platform === 'ios') {
    return {
      nextState: {
        retained: state.retained ?? cleanTarget,
        pendingNavigation: cleanTarget,
        dismissSeq: nextSeq,
      },
      mode: 'wait_dismiss',
      dismissSeq: nextSeq,
    };
  }

  return {
    nextState: {
      retained: null,
      pendingNavigation: null,
      dismissSeq: nextSeq,
    },
    mode: 'immediate_after_close',
    dismissSeq: nextSeq,
  };
}

/**
 * Idempotently finalize modal dismissal from either native `onDismiss` or
 * the fallback timer. Guarantees at most one navigation dispatch per request
 * and clears retained state so `<Modal>` unmounts cleanly after closing.
 */
export function completeOrderBookDismiss(
  state: OrderBookModalTransitionState,
  expectedDismissSeq?: number,
): {
  nextState: OrderBookModalTransitionState;
  navigateTo: ResourceDetailNavTarget | null;
  didConsume: boolean;
} {
  if (expectedDismissSeq !== undefined && expectedDismissSeq !== state.dismissSeq) {
    return {
      nextState: state,
      navigateTo: null,
      didConsume: false,
    };
  }

  if (!state.retained && !state.pendingNavigation) {
    return {
      nextState: state,
      navigateTo: null,
      didConsume: false,
    };
  }

  return {
    nextState: {
      retained: null,
      pendingNavigation: null,
      dismissSeq: state.dismissSeq + 1,
    },
    navigateTo: state.pendingNavigation,
    didConsume: true,
  };
}

/**
 * Resolve which target should be rendered while the modal is open or animating out.
 */
export function resolveOrderBookDisplayTarget(
  state: OrderBookModalTransitionState,
  params: {visible: boolean; resourceType: string | null; shard: string},
): ResourceDetailNavTarget | null {
  if (params.visible && params.resourceType) {
    return {resourceType: params.resourceType, shard: params.shard};
  }
  return state.retained;
}
