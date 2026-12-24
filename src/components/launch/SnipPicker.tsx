import { ChevronDown, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import styles from "./LaunchWindow.module.css";

export function Choice<T extends string>({
	label,
	value,
	items,
	choose,
	disabled,
	onOpen,
	icon: Icon,
	compact,
}: {
	label: string;
	value: T;
	items: readonly (readonly [T, string, LucideIcon?])[];
	choose: (item: T) => void;
	disabled?: boolean;
	icon?: LucideIcon;
	compact?: boolean;
	onOpen?: (open: boolean) => void;
}) {
	const [open, setOpen] = useState(false);
	const currentName = items.find(([id]) => id === value)?.[1] ?? label;
	function toggle(next: boolean) {
		setOpen(next);
		onOpen?.(next);
	}
	return (
		<div
			className="relative"
			onBlur={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget)) toggle(false);
			}}
		>
			<button
				type="button"
				aria-label={label}
				disabled={disabled}
				aria-expanded={open}
				className="snip-choice-trigger"
				data-compact={compact || undefined}
				title={compact ? `${label}：${currentName}` : undefined}
				onClick={() => toggle(!open)}
			>
				{Icon && <Icon size={20} strokeWidth={1.75} />}
				{(!compact || !Icon) && <span className="max-w-20 truncate">{currentName}</span>}
				<ChevronDown size={compact ? 12 : 14} />
			</button>
			{open && (
				<motion.div
					className={styles.hudPopover + " snip-menu"}
					initial={{ opacity: 0, y: -4 }}
					animate={{ opacity: 1, y: 0 }}
					transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.8 }}
				>
					{items.map(([id, name, ItemIcon]) => (
						<button
							type="button"
							key={id}
							aria-pressed={id === value}
							className="gap-2 flex items-center"
							style={{ fontFamily: onOpen && !compact ? name : undefined }}
							onClick={() => {
								choose(id);
								toggle(false);
							}}
						>
							{ItemIcon && <ItemIcon size={16} />} {name}
						</button>
					))}
				</motion.div>
			)}
		</div>
	);
}

function hsv(hex: string) {
	const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
	const v = Math.max(r, g, b);
	const d = v - Math.min(r, g, b);
	const sector = v === r ? g - b : v === g ? b - r + 2 * d : r - g + 4 * d;
	return { h: d ? (360 + (60 * sector) / d) % 360 : 0, s: v ? d / v : 0, v };
}

export function Spectrum({ color, setColor }: { color: string; setColor: (hex: string) => void }) {
	const [{ h, s, v }, setHSV] = useState(() => hsv(color));
	const [hex, setHex] = useState(color);
	function update(h: number, s: number, v: number) {
		setHSV({ h, s, v });
		const rgb = [5, 3, 1].map((offset) => {
			const k = (offset + h / 60) % 6;
			const c = v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)));
			return Math.round(c * 255)
				.toString(16)
				.padStart(2, "0");
		});
		const next = "#" + rgb.join("");
		setHex(next);
		setColor(next);
	}
	function drag(e: React.PointerEvent<HTMLCanvasElement>) {
		const box = e.currentTarget.getBoundingClientRect();
		const clamp = (n: number) => Math.max(0, Math.min(1, n));
		update(
			h,
			clamp((e.clientX - box.left) / box.width),
			clamp(1 - (e.clientY - box.top) / box.height),
		);
	}
	return (
		<div className="col-span-full grid gap-2">
			<canvas
				aria-label="饱和度与明度"
				className="h-28 w-full touch-none rounded-xl"
				style={{
					background: `radial-gradient(circle at ${100 * s}% ${100 * (1 - v)}%, transparent 4px, white 5px, black 6px, transparent 7px), linear-gradient(transparent, black), linear-gradient(90deg, white, hsl(${h} 100% 50%))`,
				}}
				onPointerDown={(e) => {
					e.currentTarget.setPointerCapture(e.pointerId);
					drag(e);
				}}
				onPointerMove={(e) => {
					if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e);
				}}
			/>
			<input
				type="range"
				aria-label="色相"
				min={0}
				max={359}
				value={h}
				onChange={(e) => update(+e.target.value, s, v)}
			/>
			<input
				aria-label="HEX"
				className="rounded-full bg-white/10 px-3 text-center tabular-nums"
				value={hex}
				maxLength={7}
				onBlur={() => setHex(color)}
				onChange={(e) => {
					const next = e.target.value;
					setHex(next);
					if (/^#?[0-9a-f]{6}$/i.test(next)) {
						const valid = "#" + next.slice(-6);
						setHSV(hsv(valid));
						setColor(valid);
					}
				}}
			/>
		</div>
	);
}
