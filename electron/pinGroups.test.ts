import { expect, it } from "vitest";
import { PinGroupManager } from "./pinGroups";

it("creates the second group only after a pin, then wraps around", () => {
	const groups = new PinGroupManager<string>();
	expect(groups.switchNextGroup().activeGroup.id).toBe(1);
	groups.addPin("a");
	expect(groups.switchNextGroup()).toEqual({
		hide: ["a"],
		show: [],
		activeGroup: { id: 2, name: "贴图组 2" },
	});
	groups.addPin("b");
	expect(groups.switchNextGroup()).toMatchObject({ hide: ["b"], show: ["a"] });
	expect(groups.listGroups()).toEqual([
		{ id: 1, name: "贴图组 1", active: true, count: 1 },
		{ id: 2, name: "贴图组 2", active: false, count: 1 },
	]);
});
it("keeps inactive pins hidden, restores visibility on add and switch", () => {
	const groups = new PinGroupManager<number>();
	groups.addPin(1);
	groups.createGroup("Work");
	groups.addPin(2);
	expect(groups.toggleVisibility().show).toEqual([]);
	expect(groups.toggleVisibility().show).toEqual([2]);
	groups.toggleVisibility();
	expect(groups.addPin(3).show).toEqual([2, 3]);
	groups.toggleVisibility();
	expect(groups.switchToGroup(1).show).toEqual([1]);
	expect(groups.switchNextGroup().activeGroup.name).toBe("Work");
});
it("moves pins without resurrecting closed pins or discarding empty groups", () => {
	const groups = new PinGroupManager<number>();
	groups.createGroup();
	groups.addPin(1);
	expect(groups.movePinToGroup(1, 1).hide).toEqual([1]);
	expect(groups.listPins(2)).toEqual([]);
	expect(groups.switchNextGroup().show).toEqual([1]);
	groups.removePin(1);
	expect(groups.movePinToGroup(1, 2).show).toEqual([]);
	expect(groups.listPins()).toEqual([]);
	expect(groups.listGroups()[0]).toMatchObject({ count: 0, active: true });
	expect(() => groups.switchToGroup(99)).toThrow();
	expect(groups.activeGroupId).toBe(1);
});
