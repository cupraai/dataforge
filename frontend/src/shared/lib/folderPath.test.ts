import { describe, expect, it } from "vite-plus/test";
import {
  folderPathsEqual,
  isInsideFolder,
  normalizeFolderPath,
  parentFolderPath,
  parseDirectFolderPath,
} from "./folderPath";

describe("folderPath", () => {
  it("preserves Windows drive roots when normalizing", () => {
    expect(normalizeFolderPath("C:\\")).toBe("C:\\");
    expect(normalizeFolderPath("C:")).toBe("C:\\");
    expect(normalizeFolderPath("c:/")).toBe("C:\\");
  });

  it("treats drive root paths as equal", () => {
    expect(folderPathsEqual("C:\\", "C:")).toBe(true);
    expect(folderPathsEqual("C:/", "C:\\")).toBe(true);
  });

  it("still normalizes regular folder paths", () => {
    expect(normalizeFolderPath("C:/Photos/Vacation/")).toBe("C:\\Photos\\Vacation");
  });

  it("keeps POSIX paths in their own separators", () => {
    expect(normalizeFolderPath("/home/dev/Photos/")).toBe("/home/dev/Photos");
    expect(normalizeFolderPath("/")).toBe("/");
    expect(folderPathsEqual("/home/dev/Photos", "/home/dev/Photos/")).toBe(true);
  });

  it("folds case for Windows paths only, as their file systems do", () => {
    expect(folderPathsEqual("C:\\Photos", "c:/photos")).toBe(true);
    expect(folderPathsEqual("/home/dev/Photos", "/home/dev/photos")).toBe(false);
    expect(isInsideFolder("/home/dev/photos/A", "/home/dev/Photos")).toBe(false);
    expect(isInsideFolder("/home/dev/Photos/A", "/home/dev/Photos")).toBe(true);
  });

  it("still treats a forward-slash network share as Windows", () => {
    expect(normalizeFolderPath("//server/share/")).toBe("\\\\server\\share");
  });

  it("parses pasted Windows, UNC, quoted, and POSIX absolute folder paths", () => {
    expect(parseDirectFolderPath("C:\\Datasets\\portraits")).toBe("C:\\Datasets\\portraits");
    expect(parseDirectFolderPath('"D:/Clips/raw/"')).toBe("D:\\Clips\\raw");
    expect(parseDirectFolderPath("\\\\nas\\media\\dataset")).toBe("\\\\nas\\media\\dataset");
    expect(parseDirectFolderPath("/mnt/data/photos/")).toBe("/mnt/data/photos");
    expect(parseDirectFolderPath("portraits")).toBeNull();
    expect(parseDirectFolderPath("   ")).toBeNull();
  });

  it("keeps drive and POSIX roots intact in parentFolderPath", () => {
    expect(parentFolderPath("C:\\file.png")).toBe("C:\\");
    expect(parentFolderPath("/file.png")).toBe("/");
    expect(parentFolderPath("C:\\Photos\\file.png")).toBe("C:\\Photos");
  });
});
