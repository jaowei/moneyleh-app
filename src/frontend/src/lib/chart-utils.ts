/** Reads a daisyUI theme token so charts follow the active theme. */
export const getDaisyColor = (prop = "--color-primary") => {
	const root = document.querySelector(":root");
	return root ? getComputedStyle(root).getPropertyValue(prop) : "";
};
