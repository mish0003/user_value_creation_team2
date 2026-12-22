export function emailLink(value:string):string|null {
 return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value) && !/[?&#%]/.test(value) ? `mailto:${value}` : null;
}
export function phoneLink(value:string):string|null {
 if (!/^\+?[0-9 ()-]{3,30}$/.test(value)) return null;
 // +31 (0)6 ...: the (0) is only dialled inside the country, so it is left out after a country code
 const number = value.startsWith('+') ? value.replace(/\(\s*0\s*\)/, '') : value;
 return `tel:${number.replace(/[ ()-]/g,'')}`;
}
