import { find, owner, readFolder, show } from "./shared.js";

const folder = find<HTMLInputElement>("folder")!;
folder.addEventListener("change", () => show(async () => {
  const { artifact } = await owner("artifacts/install", await readFolder(folder));
  location.href = `/a/${artifact}`;
}));
