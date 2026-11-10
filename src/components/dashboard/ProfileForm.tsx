'use client';

import Image from 'next/image';
import { useRef } from 'react';

import {
  CHECK_FIELDS_MESSAGE,
  actionError,
  fieldErrorsFrom,
  formValues,
  listValue,
  textValue,
  type ActionState,
} from '@/app/dashboard/_lib/state';
import {
  DESCRIPTION_MAX,
  LOGO_ACCEPT,
  MISSION_MAX,
  profileFormInput,
  profileSchema,
  sliderFieldName,
} from '@/app/dashboard/_lib/schemas';
import type { SliderGroup } from '@/app/dashboard/_lib/vector';
import type { EditableVectorKey } from '@/app/dashboard/_lib/vector-keys';
import {
  CheckboxField,
  FileField,
  Fieldset,
  FormMessage,
  SubmitButton,
  TextArea,
  TextField,
} from '@/components/form';
import { CAUSE_AREAS } from '@/data/cause-areas';
import { CITY_OPTIONS } from '@/data/cities';

import { RangeField } from './RangeField';
import { uploadLogo as browserUploadLogo, type LogoUploadResult } from './logo-upload';
import { useDashboardAction, type DashboardAction } from './useDashboardAction';

export interface ProfileFormValues {
  mission: string;
  description: string;
  website: string;
  phone: string;
  donate_url: string;
  cause_areas: readonly string[];
  cities_served: readonly string[];
  countywide: boolean;
  /** Slider values, 0 to 100. */
  vector: Record<EditableVectorKey, number>;
}

/** The fields the filing import can fill (SPEC 7.6). */
type FillableField = 'mission' | 'description' | 'website' | 'donate_url';

/** Which fields are still as the import wrote them. A field left out is not. */
export type FilledFields = Partial<Record<FillableField, boolean>>;

export interface ProfileFormProps {
  action: DashboardAction;
  orgId: string;
  orgName: string;
  initial: ProfileFormValues;
  sliderGroups: readonly SliderGroup[];
  /** The current logo's public URL, or null when none is uploaded. */
  logoUrl: string | null;
  /** Fields the import filled and nobody has changed. Each gets a note saying where it came from. */
  filled?: FilledFields;
  /** Injected in tests; defaults to the browser upload to Supabase Storage. */
  uploadLogo?: (orgId: string, file: File) => Promise<LogoUploadResult>;
}

const LIST_FIELDS = ['cause_areas', 'cities_served'];

/** A field and its note, on the spacing .vcn-form-field gives a field's own lines. */
const FIELD_WITH_NOTE = 'flex flex-col gap-space-2';

const FILLED_NOTES: Record<FillableField, string> = {
  mission: 'From your latest IRS filing. Edit it to make it yours.',
  description: 'From your latest IRS filing. Edit it to make it yours.',
  website: 'From your latest IRS filing.',
  donate_url: 'We found this on your website. Check that it goes to your donation page.',
};

/** Links a field to its note, so a screen reader says where the value came from. */
function filledNoteId(field: FillableField, filled: FilledFields): string | undefined {
  return filled[field] ? `${field}-filled-note` : undefined;
}

/** The caption under a field the import filled. The member is the one person who can check it. */
function FilledNote({ field, filled }: { field: FillableField; filled: FilledFields }) {
  const id = filledNoteId(field, filled);
  if (!id) return null;
  return (
    <p id={id} className="t-caption text-ink-muted">
      {FILLED_NOTES[field]}
    </p>
  );
}

/** The file chosen in the form's logo input, read from the input itself, or null. */
function chosenLogo(form: HTMLFormElement | null): File | null {
  const input = form?.elements.namedItem('logo') as HTMLInputElement | null | undefined;
  const file = input?.files?.[0];
  return file && file.size > 0 ? file : null;
}

/** The values to show: what was just submitted when the action echoed it, else the saved row. */
function shownValues(state: ActionState, initial: ProfileFormValues): ProfileFormValues {
  const echoed = state.values;
  if (!echoed) return initial;
  const vector = { ...initial.vector };
  for (const key of Object.keys(vector) as EditableVectorKey[]) {
    const raw = Number(textValue(echoed, sliderFieldName(key), String(vector[key])));
    if (Number.isFinite(raw)) vector[key] = raw;
  }
  return {
    mission: textValue(echoed, 'mission'),
    description: textValue(echoed, 'description'),
    website: textValue(echoed, 'website'),
    phone: textValue(echoed, 'phone'),
    donate_url: textValue(echoed, 'donate_url'),
    cause_areas: listValue(echoed, 'cause_areas'),
    cities_served: listValue(echoed, 'cities_served'),
    countywide: textValue(echoed, 'countywide') === 'on',
    vector,
  };
}

/** The Profile tab: what the Directory shows about you, your logo, and "What you do". */
export function ProfileForm({
  action,
  orgId,
  orgName,
  initial,
  sliderGroups,
  logoUrl,
  filled = {},
  uploadLogo = browserUploadLogo,
}: ProfileFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction] = useDashboardAction(action, {
    // The logo goes to Storage first; the action then saves its path with everything else, so
    // the file itself never travels with the form. The fields are checked before the upload, so a
    // save the action would refuse never replaces the public logo.
    before: async (formData) => {
      formData.delete('logo');
      const file = chosenLogo(formRef.current);
      if (!file) return null;
      const checked = profileSchema.safeParse(profileFormInput(formData));
      if (!checked.success) {
        return actionError(
          CHECK_FIELDS_MESSAGE,
          fieldErrorsFrom(checked.error.issues),
          formValues(formData, LIST_FIELDS),
        );
      }
      const uploaded = await uploadLogo(orgId, file);
      if (!uploaded.ok) {
        return actionError(
          CHECK_FIELDS_MESSAGE,
          { logo: uploaded.message },
          formValues(formData, LIST_FIELDS),
        );
      }
      formData.set('logo_path', uploaded.path);
      return null;
    },
  });
  const values = shownValues(state, initial);
  const errors = state.fieldErrors;
  // A logo uploaded on a save that was then refused: sent again with the next save, so it is not
  // lost when the file input resets.
  const pendingLogo = state.status === 'error' ? textValue(state.values, 'logo_path') : '';
  // Each group's error sits under its legend, where Fieldset renders it as "<id>-error", and is
  // also linked to every box in the group, so it is heard on whichever box has focus. The group ids
  // differ from the checkbox names, so form.elements never mixes a fieldset into a group.
  const causeErrorId = errors.cause_areas ? 'cause-areas-error' : undefined;
  const cityErrorId = errors.cities_served ? 'cities-served-error' : undefined;

  return (
    <form
      ref={formRef}
      action={formAction}
      className="flex flex-col gap-space-8"
      aria-label="Your profile"
    >
      <section aria-labelledby="profile-about" className="vcn-form">
        <h2 id="profile-about" className="t-heading-2 text-ink">
          About your organization
        </h2>
        <div className={FIELD_WITH_NOTE}>
          <TextArea
            id="mission"
            label="Mission"
            hint="One or two sentences. It shows on your Directory card and your profile."
            maxLength={MISSION_MAX}
            defaultValue={values.mission}
            error={errors.mission}
            aria-describedby={filledNoteId('mission', filled)}
          />
          <FilledNote field="mission" filled={filled} />
        </div>
        <div className={FIELD_WITH_NOTE}>
          <TextArea
            id="description"
            label="Description"
            hint="This renders as Markdown on your profile: a blank line starts a new paragraph, **bold** and [links](https://example.org) work, and so do lists."
            maxLength={DESCRIPTION_MAX}
            rows={10}
            defaultValue={values.description}
            error={errors.description}
            aria-describedby={filledNoteId('description', filled)}
          />
          <FilledNote field="description" filled={filled} />
        </div>
        <div className={FIELD_WITH_NOTE}>
          <TextField
            id="website"
            label="Website"
            inputMode="url"
            autoComplete="url"
            hint="Starts with https:// or http://. We add https:// if you leave it off."
            defaultValue={values.website}
            error={errors.website}
            aria-describedby={filledNoteId('website', filled)}
          />
          <FilledNote field="website" filled={filled} />
        </div>
        <TextField
          id="phone"
          type="tel"
          label="Phone"
          autoComplete="tel"
          defaultValue={values.phone}
          error={errors.phone}
        />
        <div className={FIELD_WITH_NOTE}>
          <TextField
            id="donate_url"
            label="Donate page"
            inputMode="url"
            hint="Your own donation page. Your profile links to it; this site never takes donations."
            defaultValue={values.donate_url}
            error={errors.donate_url}
            aria-describedby={filledNoteId('donate_url', filled)}
          />
          <FilledNote field="donate_url" filled={filled} />
        </div>
      </section>

      <section aria-labelledby="profile-logo" className="vcn-form">
        <h2 id="profile-logo" className="t-heading-2 text-ink">
          Logo
        </h2>
        {logoUrl ? (
          <div className="flex items-center gap-space-4">
            <Image
              src={logoUrl}
              alt={`${orgName} logo`}
              width={96}
              height={96}
              unoptimized
              className="h-24 w-24 rounded-md border border-line bg-surface-raised object-contain p-space-2"
            />
            <p className="t-body-sm text-ink-muted">Your current logo.</p>
          </div>
        ) : (
          <p className="t-body-sm text-ink-muted">
            No logo yet. Your profile shows one only after you upload it.
          </p>
        )}
        <FileField
          id="logo"
          label={logoUrl ? 'Replace logo' : 'Upload a logo'}
          accept={LOGO_ACCEPT}
          hint="PNG, JPEG or WebP, up to 2 MB. It uploads when you save."
          error={errors.logo}
        />
        {pendingLogo ? (
          <>
            <input type="hidden" name="logo_path" value={pendingLogo} />
            <p className="t-body-sm text-ink-muted">
              Your new logo is uploaded. It is attached when your profile saves.
            </p>
          </>
        ) : null}
      </section>

      <section aria-labelledby="profile-where" className="vcn-form">
        <h2 id="profile-where" className="t-heading-2 text-ink">
          Causes and cities
        </h2>
        <Fieldset
          id="cause-areas"
          legend="Cause areas"
          hint="Choose up to five."
          error={errors.cause_areas}
        >
          {CAUSE_AREAS.map((cause) => (
            <CheckboxField
              key={cause.key}
              id={`cause-${cause.key}`}
              name="cause_areas"
              value={cause.key}
              label={cause.label}
              defaultChecked={values.cause_areas.includes(cause.key)}
              aria-describedby={causeErrorId}
            />
          ))}
        </Fieldset>
        <Fieldset
          id="cities-served"
          legend="Cities served"
          hint="Every city where you run programs."
          error={errors.cities_served}
        >
          {CITY_OPTIONS.map((city) => (
            <CheckboxField
              key={city}
              id={`city-${city.toLowerCase().replace(/[^a-z]+/g, '-')}`}
              name="cities_served"
              value={city}
              label={city}
              defaultChecked={values.cities_served.includes(city)}
              aria-describedby={cityErrorId}
            />
          ))}
        </Fieldset>
        <CheckboxField
          id="countywide"
          label="We serve all of Ventura County"
          hint="Countywide organizations match donors in every city."
          defaultChecked={values.countywide}
        />
      </section>

      <section aria-labelledby="profile-what" className="vcn-form">
        <h2 id="profile-what" className="t-heading-2 text-ink">
          What you do
        </h2>
        <p className="t-body text-ink">
          Donor Match compares these answers with what donors tell the quiz. Move each slider to
          show how much of your work it describes, from 0 for none to 100 for all of it.
        </p>
        {sliderGroups.map((group) => (
          <Fieldset key={group.id} legend={group.legend} hint={group.hint}>
            {group.sliders.map((slider) => (
              <RangeField
                key={slider.key}
                id={`slider-${slider.key.replace('.', '-')}`}
                name={sliderFieldName(slider.key)}
                label={slider.label}
                defaultValue={values.vector[slider.key]}
                error={errors[sliderFieldName(slider.key)]}
              />
            ))}
          </Fieldset>
        ))}
        <p className="t-caption text-ink-muted">
          Giving money stays at 100 for every organization, because every donor can give money.
          Organization size comes from the revenue you report to the IRS and is not edited here.
        </p>
      </section>

      <div className="vcn-form flex flex-col gap-space-4">
        <FormMessage
          error={state.status === 'error' ? state.message : null}
          success={state.status === 'success' ? state.message : null}
        />
        <div className="vcn-form-actions">
          <SubmitButton pendingLabel="Saving">Save profile</SubmitButton>
        </div>
      </div>
    </form>
  );
}
