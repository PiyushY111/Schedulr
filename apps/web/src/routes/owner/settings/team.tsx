import { useSuspenseQuery } from '@tanstack/react-query';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@scheduler/ui';

import { teamQueryOptions } from '../../../features/team/api.ts';
import { InviteForm } from '../../../features/team/components/invite-form.tsx';
import { InvitesList, MembersList } from '../../../features/team/components/team-lists.tsx';

/** Phase 13 M0: owner only (route guard + server 403). Co-hosts never see this page. */
export function TeamSettings() {
  const { data: team } = useSuspenseQuery(teamQueryOptions);

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Invite a co-host</CardTitle>
          <CardDescription>
            Co-hosts connect their own calendar and set their own hours. They can&apos;t change your
            event types or settings. The link in the email works for 7 days.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <InviteForm />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
          <CardDescription>You and the co-hosts who accepted.</CardDescription>
        </CardHeader>
        <CardContent>
          <MembersList members={team.members} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Pending invites</CardTitle>
          <CardDescription>Resending sends a new link; the old one stops working.</CardDescription>
        </CardHeader>
        <CardContent>
          <InvitesList invites={team.invites} />
        </CardContent>
      </Card>
    </>
  );
}
