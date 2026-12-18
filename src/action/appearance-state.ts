import definitions from "./native-data.json";
import { resolveItemProperties } from "./item-properties";
import type { CharacterSummary } from "../shared/types";

type ItemRule = { Effect?: string[]; Block?: string[]; AllowActivityOn?: string[]; AllowActivity?: string[]; Expose?: string[]; SetPose?: string[]; AllowActivePose?: string[]; TypeRecord?: Record<string, unknown>; unknown?: boolean };
type AppearanceItem = { Group?: string; Name?: string; Property?: ItemRule; Asset?: ItemRule & { Name?: string; Group?: { Name?: string } } };
const mirroredZones = new Map<string, string[]>();
for (const [part, group] of Object.entries(definitions.mirrors)) {
  const zones = mirroredZones.get(group) ?? [group];
  zones.push(part);
  mirroredZones.set(group, zones);
}
export function appearanceState(character: CharacterSummary) {
  const effects = new Set<string>(), blocked = new Set<string>(), accessible = new Set<string>(), groups = new Set<string>();
  const items: { group: string; name: string; rule?: ItemRule; property?: ItemRule }[] = [];
  const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
  for (const raw of Array.isArray(character.Appearance) ? character.Appearance : []) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as AppearanceItem;
    const group = item.Asset?.Group?.Name ?? item.Group, name = item.Asset?.Name ?? item.Name;
    if (typeof group !== "string" || typeof name !== "string") continue;
    groups.add(group);
    const rule = item.Asset ?? (definitions.items as Record<string, ItemRule>)[`${group}/${name}`];
    const resolved = resolveItemProperties(group, name, item.Property);
    const effectiveProperty = resolved.property;
    items.push({ group, name, rule, property: effectiveProperty });
    // BC CharacterGetEffects and activity zone blocking union Asset and Property arrays.
    for (const [key, result] of [["Effect", effects], ["Block", blocked], ["AllowActivityOn", accessible]] as const) {
      if (key === "Effect" || group.startsWith("Item")) {
        for (const source of [rule, effectiveProperty]) for (const value of strings(source?.[key])) result.add(value);
      }
    }
  }
  // Clothing access uses Property before Asset (InventoryGetItemProperty), unlike activity Block.
  const property = (item: typeof items[number], key: "Effect" | "Block" | "Expose" | "AllowActivity" | "SetPose" | "AllowActivePose") => {
    const value = item.property?.[key] ?? item.rule?.[key];
    if (value !== undefined) return Array.isArray(value) ? strings(value) : null;
    return item.rule && !item.rule.unknown ? [] : null;
  };
  const clothingBlocks = (zone: string, slots: string[]) => items.some(item => slots.includes(item.group) && property(item, "Block")?.includes(zone));
  const covered = (zone: string, slots: string[]) => items.some(item => {
    if (!slots.includes(item.group)) return false;
    const expose = property(item, "Expose");
    return expose !== null && !expose.includes(zone);
  });
  const crotchAccessible = () => !clothingBlocks("ItemPelvis", ["Cloth", "ClothLower", "ClothOuter", "Socks", "Panties"])
    && !["ItemVulva", "ItemVulvaPiercings", "ItemButt"].every(part => covered(part, ["ClothLower", "Panties"]));
  const exposed = (zone: string) => !clothingBlocks(zone, ["Cloth", "Panties", "Socks", "ClothLower", "ItemPelvis", "ItemVulvaPiercings"])
    && !covered(zone, ["ClothLower", "Panties"]) && !effects.has(zone === "ItemButt" ? "ButtChaste" : "Chaste");
  const naked = (zone: string) => {
    if (zone === "ItemBoots") return !["ItemBoots", "Socks", "Shoes"].some(slot => groups.has(slot));
    if (zone === "ItemHands") return !["ItemHands", "Gloves"].some(slot => groups.has(slot));
    if (zone === "ItemBreast" || zone === "ItemNipples") return !covered("ItemBreast", ["Cloth", "ClothOuter", "Bra"]) && !effects.has("BreastChaste");
    if (["ItemButt", "ItemVulva", "ItemVulvaPiercings"].includes(zone)) {
      const target = zone === "ItemButt" ? "ItemButt" : "ItemVulva";
      return (target === "ItemButt" || crotchAccessible()) && exposed(target)
        && !(target === "ItemButt" && effects.has("IsPlugged"));
    }
    return true;
  };
  // CharacterItemsForActivity：除 AllowActivity 外，GagItem 與 MouthBlockedItem 依物品 Effect 判定
  // （R135 起 GagKiss／GaggedKiss 改用 MouthBlockedItem，Effect 含 BlockMouth 即可）。
  const gagEffect = /^Gag(?:VeryLight|Light|Easy|Normal|Medium|Heavy|VeryHeavy|Total[234]?)$/;
  const effectAllows = (item: typeof items[number], activity: string) => {
    if (activity === "GagItem") return !!property(item, "Effect")?.some(effect => gagEffect.test(effect));
    if (activity === "MouthBlockedItem") return !!property(item, "Effect")?.includes("BlockMouth");
    return false;
  };
  // R135 ActivityGetBlockGraph／ActivityResolveBlockedItemTarget：item-based 活動依 Activity.BlockedItemTarget
  // （預設 outerStrict）以「遮擋圖」過濾工具道具。邊為 [遮擋者, 被遮擋部位]；Block 取 Asset 與 Property 的聯集，
  // AllowActivityOn 可抵銷遮擋；Enclose 效果優先於兩者，並遮擋其他所有頂點。
  type Candidate = typeof items[number];
  const union = (item: Candidate, key: "Block" | "AllowActivityOn" | "Effect") => [...strings(item.rule?.[key]), ...strings(item.property?.[key])];
  const blockGraph = (subset: Candidate[], superset: Candidate[]) => {
    const vertices = subset.map(item => item.group);
    const edges: (readonly [string, string])[] = [];
    for (const item of subset) {
      const blockedGroups = new Set(union(item, "Block"));
      for (const group of union(item, "AllowActivityOn")) blockedGroups.delete(group);
      for (const group of blockedGroups) if (vertices.includes(group)) edges.push([item.group, group]);
    }
    const enclosing = superset.find(item => union(item, "Effect").includes("Enclose"));
    if (enclosing) {
      for (const group of vertices) if (group !== enclosing.group) edges.push([enclosing.group, group]);
      if (!vertices.includes(enclosing.group)) vertices.push(enclosing.group);
    }
    return { vertices, edges };
  };
  // DirectedGraph.getHeads／getTails（含 BC #extremiteDFS 遇到已走過的邊即整個回傳的行為，維持一致）。
  const extremities = (graph: ReturnType<typeof blockGraph>, start: string[] | null, type: "heads" | "tails") => {
    const candidates = new Set(start ?? graph.vertices);
    if (start !== null) {
      const visited = new Set<readonly [string, string]>();
      const walkFrom = (node: string): void => {
        for (const edge of graph.edges) {
          if (visited.has(edge)) return;
          visited.add(edge);
          const [superNode, subNode] = edge;
          const [toNode, fromNode] = type === "tails" ? [subNode, superNode] : [superNode, subNode];
          if (fromNode === node) { candidates.add(toNode); walkFrom(toNode); }
        }
      };
      for (const node of start) walkFrom(node);
    }
    for (const [first, second] of graph.edges) candidates.delete(type === "tails" ? first : second);
    return candidates;
  };
  const resolveBlockedItemTarget = (candidates: Candidate[], mode = "outerStrict") => {
    const groupsOf = (list: Candidate[]) => list.map(item => item.group);
    const only = (list: Candidate[], groups: Set<string>) => list.filter(item => groups.has(item.group));
    switch (mode) {
      case "all": return candidates;
      case "inner": return only(candidates, extremities(blockGraph(candidates, items), null, "tails"));
      case "outer": return only(candidates, extremities(blockGraph(candidates, items), null, "heads"));
      case "innerFuzzy": return only(items, extremities(blockGraph(items, items), groupsOf(candidates), "tails"));
      case "outerFuzzy": return only(items, extremities(blockGraph(items, items), groupsOf(candidates), "heads"));
      case "innerStrict": return only(candidates, extremities(blockGraph(items, items), groupsOf(candidates), "tails"));
      // BC 對未知值會丟錯；客戶端不能因此中斷整個清單，改用 BC 的預設值。
      default: return only(candidates, extremities(blockGraph(items, items), groupsOf(candidates), "heads"));
    }
  };
  const activityItems = (activity: string, blockedItemTarget?: string) => resolveBlockedItemTarget(items.filter(item => (property(item, "AllowActivity")?.includes(activity) || effectAllows(item, activity))
    && !(item.name === "Penis" && effects.has("Chaste"))
    && !item.rule?.Effect?.includes("UseRemote") && !item.property?.Effect?.includes("UseRemote")), blockedItemTarget);
  const hasItem = (group: string, names?: string[]) => items.some(item => item.group === group && (!names || names.includes(item.name)));
  // PoseRefresh: active poses take priority only when permitted by every worn item.
  const categories = definitions.poses as Record<string, string>;
  const byCategory = (values: string[]) => {
    const result: Record<string, string[]> = {};
    for (const value of values) if (categories[value]) (result[categories[value]] ??= []).push(value);
    return result;
  };
  const allowed: Record<string, string[]> = {}, forced: string[] = [];
  for (const item of items) {
    let set = property(item, "SetPose") ?? [];
    const active = property(item, "AllowActivePose") ?? [];
    if (!set.length && active.length) set = active.slice(0, 1);
    const allow = [...new Set([...set, ...active])];
    const parts = byCategory(allow);
    // AssetParsePosePrerequisite adds full-body alternatives to compatible poses.
    if ((parts.BodyUpper || parts.BodyLower) && (!parts.BodyUpper || parts.BodyUpper.includes("BackElbowTouch")) && (!parts.BodyLower || parts.BodyLower.includes("Kneel"))) allow.push("Hogtied");
    if (!parts.BodyUpper && parts.BodyLower?.includes("Kneel")) allow.push("AllFours");
    const mapped = byCategory(allow);
    for (const [category, values] of Object.entries(mapped)) if (values) allowed[category] = allowed[category]?.filter(pose => values.includes(pose)) ?? values;
    if ((mapped.BodyUpper || mapped.BodyLower) && !mapped.BodyFull) allowed.BodyFull = [];
    forced.push(...set);
  }
  const pose: Record<string, string> = {};
  for (const [category, candidates] of Object.entries(byCategory([...(character.ActivePose ?? []), ...forced]))) {
    const value = candidates?.find(candidate => !allowed[category] || allowed[category].includes(candidate));
    if (value) pose[category] = value;
  }
  if (pose.BodyFull) { delete pose.BodyUpper; delete pose.BodyLower; }
  else { pose.BodyUpper ??= "BaseUpper"; pose.BodyLower ??= "BaseLower"; }
  const isBlocked = (group: string, activity = false) => blocked.has(group) && !(activity && accessible.has(group));
  const zoneBlocked = (group: string) => mirroredZones.get(group)?.every(part => isBlocked(part, true)) ?? isBlocked(group, true);
  const echoNaked = (group: string) => group === "ItemHands" ? !effects.has("MergedFingers")
    : ["ItemVulva", "ItemVulvaPiercings"].includes(group) ? exposed("ItemVulva") : group === "ItemButt" ? exposed(group) : naked(group);
  return { effects, groups, naked, exposed, crotchAccessible, echoNaked, pose, hasItem, activityItems, blocked: isBlocked, zoneBlocked,
    pelvisExposed: () => !clothingBlocks("ItemPelvis", ["Cloth", "ClothLower"]) && !covered("ItemVulva", ["ClothLower"]),
    item: (group: string) => items.find(item => item.group === group) };
}

