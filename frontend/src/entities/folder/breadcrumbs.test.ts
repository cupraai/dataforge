import { describe, expect, it } from "vite-plus/test";
import { buildBreadcrumbs } from "./breadcrumbs";

describe("buildBreadcrumbs", () => {
  it("keeps POSIX paths in slashes, starting from the root", () => {
    expect(buildBreadcrumbs("/home/dev/Photos/")).toEqual([
      { name: "/", path: "/" },
      { name: "home", path: "/home" },
      { name: "dev", path: "/home/dev" },
      { name: "Photos", path: "/home/dev/Photos" },
    ]);
    expect(buildBreadcrumbs("/")).toEqual([{ name: "/", path: "/" }]);
  });

  it("splits a Windows path at its drive", () => {
    expect(buildBreadcrumbs("C:/Photos/Album")).toEqual([
      { name: "C:", path: "C:\\" },
      { name: "Photos", path: "C:\\Photos" },
      { name: "Album", path: "C:\\Photos\\Album" },
    ]);
  });
});
