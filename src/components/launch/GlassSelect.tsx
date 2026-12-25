import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import "./glassSelect.css";

export interface GlassSelectOption {
	value: string;
	label: string;
}
export interface GlassSelectProps {
	id?: string;
	ariaLabel?: string;
	value: string;
	options: readonly GlassSelectOption[];
	placeholder?: string;
	disabled?: boolean;
	className?: string;
	onChange: (value: string) => void;
}

export function GlassSelect({
	id,
	ariaLabel,
	value,
	options,
	placeholder,
	disabled,
	className = "",
	onChange,
}: GlassSelectProps) {
	const listboxId = useId();
	const trigger = useRef<HTMLButtonElement>(null);
	const menu = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const selected = options.findIndex((opt) => opt.value === value);

	function show(direction = 1) {
		setActive(selected >= 0 ? selected : direction === 1 ? 0 : options.length - 1);
		setOpen(true);
	}
	function choose(option: GlassSelectOption) {
		onChange(option.value);
		setOpen(false);
		trigger.current?.focus();
	}

	useLayoutEffect(() => {
		const list = menu.current;
		const button = trigger.current;
		if (!open || !list || !button) return;
		// The top layer escapes scrolling settings cards while preserving inherited HUD colors.
		if (typeof list.showPopover === "function") {
			list.setAttribute("popover", "manual");
			list.showPopover();
		}
		function position() {
			const box = button?.getBoundingClientRect();
			if (!box || !list) return;
			const below = window.innerHeight - box.bottom;
			const up = below < 200 && box.top > below;
			list.dataset.dropUp = String(up);
			Object.assign(list.style, {
				left: box.left + "px",
				width: box.width + "px",
				top: up ? "auto" : box.bottom + 5 + "px",
				bottom: up ? window.innerHeight - box.top + 5 + "px" : "auto",
				maxHeight: Math.max(0, Math.min(200, (up ? box.top : below) - 12)) + "px",
			});
		}
		position();
		window.addEventListener("resize", position);
		window.addEventListener("scroll", position, true);
		return () => {
			window.removeEventListener("resize", position);
			window.removeEventListener("scroll", position, true);
		};
	}, [open]);
	useLayoutEffect(() => {
		if (open) menu.current?.children[active]?.scrollIntoView?.({ block: "nearest" });
	}, [active, open]);
	useEffect(() => {
		if (!open) return;
		if (disabled) {
			setOpen(false);
			return;
		}
		function close() {
			setOpen(false);
		}
		function outside(e: Event) {
			if (e.target instanceof Node && !trigger.current?.parentElement?.contains(e.target)) close();
		}
		function handleEscape(e: KeyboardEvent) {
			if (e.key !== "Escape") return;
			e.preventDefault();
			e.stopPropagation();
			close();
			trigger.current?.focus();
		}
		window.addEventListener("keydown", handleEscape, true);
		window.addEventListener("blur", close);
		document.addEventListener("pointerdown", outside, true);
		document.addEventListener("mousedown", outside, true);
		return () => {
			window.removeEventListener("keydown", handleEscape, true);
			window.removeEventListener("blur", close);
			document.removeEventListener("pointerdown", outside, true);
			document.removeEventListener("mousedown", outside, true);
		};
	}, [open, disabled]);
	return (
		<div
			className={`glass-select ${className}`}
			onBlur={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
			}}
		>
			<button
				ref={trigger}
				type="button"
				id={id}
				role="combobox"
				aria-label={ariaLabel}
				aria-expanded={open}
				aria-haspopup="listbox"
				aria-controls={listboxId}
				aria-activedescendant={open && options[active] ? `${listboxId}-${active}` : undefined}
				disabled={disabled}
				className="glass-select-trigger"
				onClick={() => (open ? setOpen(false) : show())}
				onKeyDown={(e) => {
					if (e.key === "ArrowDown" || e.key === "ArrowUp") {
						e.preventDefault();
						const step = e.key === "ArrowDown" ? 1 : -1;
						if (!open) show(step);
						else if (options.length) setActive((active + step + options.length) % options.length);
					} else if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						if (!open) show();
						else if (options[active]) choose(options[active]);
						else setOpen(false);
					}
				}}
			>
				<span>{options[selected]?.label ?? placeholder}</span>
				<ChevronDown size={14} />
			</button>
			{open && (
				<div
					ref={menu}
					id={listboxId}
					role="listbox"
					aria-label={ariaLabel}
					className="glass-select-menu"
				>
					{options.map((opt, i) => (
						<button
							key={opt.value}
							id={`${listboxId}-${i}`}
							type="button"
							role="option"
							tabIndex={-1}
							aria-selected={opt.value === value}
							data-highlighted={active === i}
							className="glass-select-option"
							onMouseDown={(e) => e.preventDefault()}
							onMouseMove={() => setActive(i)}
							onClick={() => choose(opt)}
						>
							<span>{opt.label}</span>
							{opt.value === value && <Check size={13} />}
						</button>
					))}
				</div>
			)}
		</div>
	);
}
