-- Effect's checks in the editor: the TypeScript server runs through effect-tsgo, as `pnpm typecheck` does.
-- Neovim reads this file when `exrc` is on and Neovim starts in the repo root.
local root = vim.fn.getcwd()

vim.lsp.config('tsc', {
  cmd = function(dispatchers)
    return vim.lsp.rpc.start(
      { vim.fs.joinpath(root, 'node_modules/.bin/effect-tsgo'), 'tsc', '--lsp', '--stdio' },
      dispatchers
    )
  end,
})
