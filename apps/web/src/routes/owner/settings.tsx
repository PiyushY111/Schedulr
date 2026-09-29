import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@scheduler/ui';

export function Settings() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
        <p className="text-muted-foreground">
          Manage your account profile, timezone preferences, and calendar connections.
        </p>
      </div>

      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Profile Details</CardTitle>
            <CardDescription>
              Your public scheduling information displayed to invitees.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="display-name" className="text-sm font-medium leading-none">
                Display Name
              </label>
              <input
                id="display-name"
                type="text"
                defaultValue="System Owner"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                disabled
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="timezone" className="text-sm font-medium leading-none">
                Default Timezone
              </label>
              <input
                id="timezone"
                type="text"
                defaultValue="UTC"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                disabled
              />
            </div>
          </CardContent>
          <CardFooter>
            <Button disabled>Save Changes (Phase 2)</Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
