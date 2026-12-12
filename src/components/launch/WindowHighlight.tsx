// The border drawn around the window being recorded.
//
// The window itself is exactly the recorded window's rect (electron/windowHighlight.ts), so the
// border only has to hug the edges. It is pointer-transparent and the window never takes focus:
// the user keeps working in the window underneath.

export function WindowHighlight() {
	return (
		<div
			aria-hidden
			style={{
				position: "fixed",
				inset: 0,
				border: "3px solid #34d399",
				borderRadius: 10,
				// A second, dark outline keeps the frame readable against a light window.
				boxShadow: "0 0 0 1px rgba(0,0,0,0.55), 0 0 18px rgba(52,211,153,0.35)",
				pointerEvents: "none",
				boxSizing: "border-box",
			}}
		/>
	);
}
