export class PinGroupManager<T> {
	readonly groups = [{ id: 1, name: "贴图组 1" }];
	activeGroupId = 1;
	visible = true;
	private readonly pins = new Map<T, number>();

	private group(id: number) {
		const group = this.groups.find((g) => g.id === id);
		if (!group) throw Error("贴图组不存在");
		return group;
	}
	isVisible(pin: T) {
		return this.visible && this.pins.get(pin) === this.activeGroupId;
	}
	private changes() {
		const hide: T[] = [],
			show: T[] = [];
		for (const pin of this.pins.keys()) {
			if (this.isVisible(pin)) show.push(pin);
			else hide.push(pin);
		}
		return { hide, show, activeGroup: this.group(this.activeGroupId) };
	}
	addPin(pin: T, groupId = this.activeGroupId) {
		this.pins.set(pin, this.group(groupId).id);
		this.visible = true;
		return this.changes();
	}
	removePin(pin: T) {
		this.pins.delete(pin);
	}
	createGroup(name?: string) {
		const id = this.groups.length + 1;
		this.groups.push({ id, name: name?.trim() || "贴图组 " + id });
		return this.switchToGroup(id);
	}
	switchToGroup(groupId: number) {
		this.activeGroupId = this.group(groupId).id;
		this.visible = true;
		return this.changes();
	}
	switchNextGroup() {
		if (this.groups.length === 1 && this.pins.size) return this.createGroup();
		const index = this.groups.findIndex((g) => g.id === this.activeGroupId);
		return this.switchToGroup(this.groups[(index + 1) % this.groups.length].id);
	}
	movePinToGroup(pin: T, targetGroupId: number) {
		if (this.pins.has(pin)) this.pins.set(pin, this.group(targetGroupId).id);
		return this.changes();
	}
	toggleVisibility() {
		this.visible = !this.visible;
		return this.changes();
	}
	listPins(groupId?: number) {
		return Array.from(this.pins.keys()).filter(
			(pin) => groupId === undefined || this.pins.get(pin) === groupId,
		);
	}
	listGroups() {
		const counts = new Map<number, number>();
		for (const id of this.pins.values()) counts.set(id, (counts.get(id) ?? 0) + 1);
		return this.groups.map((g) => ({
			...g,
			count: counts.get(g.id) ?? 0,
			active: g.id === this.activeGroupId,
		}));
	}
}
