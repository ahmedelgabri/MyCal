# shadcn components, in three styles

`mira/`, `lyra/` and `rhea/` hold the same shadcn components (on Base UI) in three of shadcn's styles. They are copied as the shadcn CLI writes them, with one change: imports between components point at the style's own folder. They are kept without MyCal's lint and format rules, so a newer copy can replace them.

To add a component, run `shadcn add <name>` once per style in a scratch project created with `shadcn init -t vite -b base -p <style>`, copy the file into each folder, fix its `@/components/ui/` imports, and add its exports to the three `index.ts` files and to `index.tsx`.

`index.tsx` gives the rest of the app one import that follows the "Component style" setting. When one style is chosen, delete the other two folders and `index.tsx`.
