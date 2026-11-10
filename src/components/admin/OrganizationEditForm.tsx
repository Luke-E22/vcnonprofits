'use client';

import { useActionState } from 'react';
import { DESCRIPTION_MAX } from '@/app/dashboard/_lib/schemas';
import { CheckboxField, Fieldset, SubmitButton, TextArea, TextField } from '@/components/form';
import { CAUSE_AREAS } from '@/data/cause-areas';
import { CITY_OPTIONS } from '@/data/cities';
import {
  checkedDefault,
  IDLE_STATE,
  textDefault,
  type AdminAction,
} from '@/lib/admin/action-state';
import { hiddenFromSiteHint } from '@/lib/admin/labels';
import { ActionMessage } from './AdminActionForm';

/** The stored values the form starts from. */
export interface OrganizationEditValuesProp {
  id: string;
  name: string;
  mission: string | null;
  description: string | null;
  website: string | null;
  donate_url: string | null;
  cause_areas: string[];
  cities_served: string[];
  countywide: boolean;
  donor_match_eligible: boolean;
  featured_comped: boolean;
  founding_partner: boolean;
  /** The admin hide. The IRS status is shown on the page, never edited here. */
  admin_hidden: boolean;
  /** Set when it is the source of a merge: unhiding it clears the merge record. */
  merged: boolean;
}

function slugId(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

// The Fieldset error ids (`${id}-error`). The group is described by its error, and each box in
// it names the same line too, so the error is read whichever way focus arrives.
const CAUSE_ERROR_ID = 'cause_areas-error';
const CITIES_ERROR_ID = 'cities_served-error';

/** The full edit of one organization (SPEC 5.12). */
export function OrganizationEditForm({
  action,
  organization,
}: {
  action: AdminAction;
  organization: OrganizationEditValuesProp;
}) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  const values = state.values;
  const errors = state.fieldErrors;
  // Places a member saved that are not in the city list stay on the form, so saving keeps them.
  const extraCities = organization.cities_served.filter(
    (city) => !(CITY_OPTIONS as readonly string[]).includes(city),
  );

  return (
    <form action={formAction} className="vcn-form" aria-label={`Edit ${organization.name}`}>
      <input type="hidden" name="id" value={organization.id} />
      <TextField
        id="name"
        label="Name"
        hint="The monthly IRS refresh sets the name again from the IRS file, so a change here lasts until the next refresh."
        required
        maxLength={200}
        defaultValue={textDefault(values, 'name', organization.name)}
        error={errors.name}
      />
      <TextArea
        id="mission"
        label="Mission"
        maxLength={2000}
        defaultValue={textDefault(values, 'mission', organization.mission)}
        error={errors.mission}
      />
      <TextArea
        id="description"
        label="Description"
        hint="This renders as Markdown on the public profile. Clear the box to remove it."
        maxLength={DESCRIPTION_MAX}
        rows={10}
        defaultValue={textDefault(values, 'description', organization.description)}
        error={errors.description}
      />
      <TextField
        id="website"
        label="Website"
        type="url"
        hint="Starts with https:// or http://."
        defaultValue={textDefault(values, 'website', organization.website)}
        error={errors.website}
      />
      <TextField
        id="donate_url"
        label="Donate link"
        type="url"
        hint="The organization's own donation page. The site never processes donations."
        defaultValue={textDefault(values, 'donate_url', organization.donate_url)}
        error={errors.donate_url}
      />
      <Fieldset id="cause_areas" legend="Cause areas" error={errors.cause_areas}>
        {CAUSE_AREAS.map((cause) => (
          <CheckboxField
            key={cause.key}
            id={`cause-${cause.key}`}
            name="cause_areas"
            value={cause.key}
            label={cause.label}
            aria-describedby={errors.cause_areas ? CAUSE_ERROR_ID : undefined}
            defaultChecked={checkedDefault(
              values,
              'cause_areas',
              organization.cause_areas.includes(cause.key),
              cause.key,
            )}
          />
        ))}
      </Fieldset>
      <Fieldset
        id="cities_served"
        legend="Cities served"
        hint="Leave every city unticked when the cities are not known."
        error={errors.cities_served}
      >
        {[...CITY_OPTIONS, ...extraCities].map((city) => (
          <CheckboxField
            key={city}
            id={`city-${slugId(city)}`}
            name="cities_served"
            value={city}
            label={city}
            aria-describedby={errors.cities_served ? CITIES_ERROR_ID : undefined}
            defaultChecked={checkedDefault(
              values,
              'cities_served',
              organization.cities_served.includes(city),
              city,
            )}
          />
        ))}
      </Fieldset>
      <Fieldset legend="Flags">
        <CheckboxField
          id="countywide"
          label="Serves the whole county"
          defaultChecked={checkedDefault(values, 'countywide', organization.countywide)}
        />
        <CheckboxField
          id="donor_match_eligible"
          label="Eligible for Donor Match"
          hint="Untick for private foundations, grantmakers and organizations that opt out."
          defaultChecked={checkedDefault(
            values,
            'donor_match_eligible',
            organization.donor_match_eligible,
          )}
        />
        <CheckboxField
          id="featured_comped"
          label="Featured comp"
          hint="Featured is never set by hand. It is on when the organization holds an active Featured add-on, is a founding partner or has this comp, and saving recomputes it at once with reconcile_featured."
          defaultChecked={checkedDefault(values, 'featured_comped', organization.featured_comped)}
        />
        <CheckboxField
          id="founding_partner"
          label="Founding partner"
          hint="Founding partners are Featured and post News without a limit. Saving gives a new founding partner a comped founding membership when it has none."
          defaultChecked={checkedDefault(values, 'founding_partner', organization.founding_partner)}
        />
        <CheckboxField
          id="admin_hidden"
          label="Hidden from the site"
          hint={hiddenFromSiteHint(organization.merged)}
          defaultChecked={checkedDefault(values, 'admin_hidden', organization.admin_hidden)}
        />
      </Fieldset>
      <ActionMessage state={state} />
      <div>
        <SubmitButton pendingLabel="Saving">Save changes</SubmitButton>
      </div>
    </form>
  );
}
