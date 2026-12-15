/** 剧本/舞台 motion 引用：旧 ID 不变，显式前缀只做解析，不代表已通过目录准入。 */
import { MOTION_REFERENCE_MAX } from '@wbfm/shared/schemas';

export type ScriptMotionReference =
  | { kind: 'procedural'; id: string }
  | { kind: 'vrma'; id: string; legacyFileRef: boolean };

const LEGACY_FILE_REF_MAX = 160;
const SCRIPT_ID_MAX = 160;

export function parseScriptMotionReference(value: string): ScriptMotionReference | null {
  const motion = value.trim();
  if (!motion) return null;
  if (motion.startsWith('vrma:')) {
    const id = motion.slice('vrma:'.length).trim();
    return id && motion.length <= MOTION_REFERENCE_MAX
      ? { kind: 'vrma', id: `vrma:${id}`, legacyFileRef: false }
      : null;
  }
  if (motion.startsWith('motion:')) {
    const id = motion.slice('motion:'.length).trim();
    return id && id.length <= LEGACY_FILE_REF_MAX
      ? { kind: 'vrma', id: `motion:${id}`, legacyFileRef: true }
      : null;
  }
  if (motion.startsWith('procedural:')) {
    const id = motion.slice('procedural:'.length).trim();
    return id && id.length <= SCRIPT_ID_MAX
      ? { kind: 'procedural', id }
      : null;
  }
  return motion.length <= SCRIPT_ID_MAX ? { kind: 'procedural', id: motion } : null;
}
