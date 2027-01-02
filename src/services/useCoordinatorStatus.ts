import { useCallback, useSyncExternalStore } from 'react';
import type {
  AnalysisCoordinatorStatus,
  GameAnalysisCoordinator,
} from './analysisCoordinator';

export function useCoordinatorStatus(
  coordinator: GameAnalysisCoordinator,
): AnalysisCoordinatorStatus {
  const subscribe = useCallback(
    (onStoreChange: () => void) => coordinator.subscribeStatus(onStoreChange),
    [coordinator],
  );
  const getSnapshot = useCallback(() => coordinator.getStatus(), [coordinator]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
