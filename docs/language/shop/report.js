// Writes a stock report one line at a time, with whatever writer it is given.

export async function eachLine(lines, write) {
  for (const line of lines) await write(line);
  return lines.length;
}
