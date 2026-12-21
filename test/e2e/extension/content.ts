import script from "@/entrypoints/content/index.ts";

// The product registers this file by itself, and WXT calls `main` in the finished build.
void script.main();
