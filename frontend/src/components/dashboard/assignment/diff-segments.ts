import type { VersionDiffSection } from "@/interface/lecturerLoop.interface";

export type DiffSegment = { kind: "same" | "removed" | "added"; text: string };

export function diffSegments(ops: VersionDiffSection["ops"]): DiffSegment[] {
  return ops.flatMap((op): DiffSegment[] => {
    switch (op.tag) {
      case "equal":
        return [{ kind: "same", text: op.new }];
      case "delete":
        return [{ kind: "removed", text: op.old }];
      case "insert":
        return [{ kind: "added", text: op.new }];
      case "replace":
        return [
          { kind: "removed", text: op.old },
          { kind: "added", text: op.new },
        ];
    }
  });
}
