# Scripts

Every script in the repository is a command of one tool, built with
[Stricli](https://bloomberg.github.io/stricli/) and run by Bun.

```sh
bun cli                        # Lists the commands
bun cli bookshelf              # Lists the commands of a group
bun cli bookshelf atlas --help # Says what one does and takes
```

| Group       | What it does                                                        |
| ----------- | ------------------------------------------------------------------- |
| (none)      | `dev`, `sync`, `build` and `check`, for the whole repository        |
| `bookshelf` | Looks up book details, fetches and enhances covers, draws the books |
| `portrait`  | Turns a photo into the files the portrait is grown from             |
| `signature` | Cuts out the signature and the dog, and measures the dog's movement |
| `site`      | Makes the favicon, image data and fonts, and verifies a built site  |
| `measure`   | Serves the built site, and holds it to its performance budgets      |
| `test`      | Runs the browser tests                                              |

## Add a command

A group's `routes.ts` names each command, describes its flags as one Zod object, and says which file
does the work:

```ts
atlas: command({
  brief: "Draw every book for the shelf and the table",
  input: z.object({
    limit: wholeNumber(1, 1000).optional().describe("Draw only this many, to look at"),
  }),
  load: async () => (await import("./atlas/sync")).syncAtlas,
}),
```

- The schema is the only description of a flag. Its name, help text and type all come from it, and the
  command runs only on what it has accepted. A rule between two flags is a `.refine()` on the object.
- The work is imported when the command runs, so `--help` stays quick and one command's packages
  cannot break another's.
- Read a data file through a schema with `read`, and an environment variable through
  `command-line/environment.ts`. Both fail with a message that says what is wrong.
- Write scripts in TypeScript here rather than beside the code they serve, and leave Python out.
