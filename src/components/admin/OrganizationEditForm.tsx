'use client';

import { useActionState, type ReactNode } from 'react';
import { CircleAlert } from 'lucide-react';
import {
  CheckboxField,
  Fieldset,
  SelectField,
  SubmitButton,
  TextArea,
  TextField,
} from '@/components/form';
import { CAUSE_AREAS } from '@/data/cause-areas';
import { CITY_OPTIONS } from '@/data/cities';
import {
  checkedDefault,
  IDLE_STATE,
  textDefault,
  type AdminAction,
} from '@/lib/admin/action-state';
import { ActionMessage } from './AdminActionForm';

/** The stored values the form starts from. */
export interface OrganizationEditValuesProp {
  id: string;
  name: string;
  mission: string | null;
  website: string | null;
  donate_url: string | null;
  cause_areas: string[];
  cities_served: string[];
  countywide: boolean;
  donor_match_eligible: boolean;
  featured_comped: boolean;
  founding_partner: boolean;
  irs_status: string;
}

const IRS_STATUS_OPTIONS = [
  { value: 'active', label: 'Active: shown in the Directory' },
  { value: 'revoked', label: 'Revoked: hidden' },
  { value: 'unknown', label: 'Unknown: hidden' },
];

function slugId(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

/**
 * The error under a group of checkboxes. Fieldset takes no error, so each box in the group names
 * this line in its aria-describedby instead; it reads like the FieldError under a single field.
 */
function GroupError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="vcn-form-error">
      <CircleAlert size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
      <span>{children}</span>
    </p>
  );
}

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
      <Fieldset legend="Cause areas">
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
        {errors.cause_areas ? (
          <GroupError id={CAUSE_ERROR_ID}>{errors.cause_areas}</GroupError>
        ) : null}
      </Fieldset>
      <Fieldset
        legend="Cities served"
        hint="Leave every city unticked when the cities are not known."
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
        {errors.cities_served ? (
          <GroupError id={CITIES_ERROR_ID}>{errors.cities_served}</GroupError>
        ) : null}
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
      </Fieldset>
      <SelectField
        id="irs_status"
        label="IRS status"
        hint="Revoked and unknown hide the profile from the Directory and Donor Match. The monthly IRS refresh sets this again from the IRS file; a hide made here is recorded, and the Data screen puts it back."
        options={IRS_STATUS_OPTIONS}
        defaultValue={textDefault(values, 'irs_status', organization.irs_status)}
        error={errors.irs_status}
      />
      <ActionMessage state={state} />
      <div>
        <SubmitButton pendingLabel="Saving">Save changes</SubmitButton>
      </div>
    </form>
  );
}
