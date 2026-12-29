import { KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";

// Touch needs a delay, not a distance: the browser claims the gesture for scrolling before 5px, and the drag never starts.

const TOUCH_ACTIVATION_DELAY_MS = 220;
const TOUCH_ACTIVATION_TOLERANCE_PX = 8;
const MOUSE_ACTIVATION_DISTANCE_PX = 5;

interface UseDndSensorsOptions {
  enabled?: boolean;
  keyboard?: boolean;
}

export function useDndSensors({ enabled = true, keyboard = false }: UseDndSensorsOptions = {}) {
  const mouseSensor = useSensor(MouseSensor, {
    activationConstraint: { distance: MOUSE_ACTIVATION_DISTANCE_PX },
  });
  const touchSensor = useSensor(TouchSensor, {
    activationConstraint: {
      delay: TOUCH_ACTIVATION_DELAY_MS,
      tolerance: TOUCH_ACTIVATION_TOLERANCE_PX,
    },
  });
  const keyboardSensor = useSensor(KeyboardSensor, {
    coordinateGetter: sortableKeyboardCoordinates,
  });

  return useSensors(
    enabled ? mouseSensor : undefined,
    enabled ? touchSensor : undefined,
    enabled && keyboard ? keyboardSensor : undefined
  );
}
