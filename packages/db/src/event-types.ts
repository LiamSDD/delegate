import { RUN_EVENT_TYPES, type RunEventType } from "@delegate/runtime";

export { RUN_EVENT_TYPE_SQL_PATTERN } from "./event-type-pattern";
export { RUN_EVENT_TYPES, type RunEventType };

export function isRunEventType(value: string): value is RunEventType {
  return (RUN_EVENT_TYPES as readonly string[]).includes(value);
}
