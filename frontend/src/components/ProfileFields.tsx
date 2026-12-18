// The profile questions, used by BOTH the sign-up form and the profile settings page,
// so the two can never drift apart.

import { CheckboxField, SelectField, TextField } from './ui'
import {
  AGE_RANGES,
  EDUCATION_LEVELS,
  EVENT_OPT_IN_TEXT,
  LGAS,
  WHATSAPP_OPT_IN_TEXT,
  type FormErrors,
  type ProfileFormValues,
} from '../lib/forms'

type Props = {
  values: ProfileFormValues
  errors: FormErrors<ProfileFormValues>
  onChange: (patch: Partial<ProfileFormValues>) => void
}

export function ProfileFields({ values, errors, onChange }: Props) {
  return (
    <>
      <TextField
        label="Full name"
        autoComplete="name"
        value={values.full_name}
        error={errors.full_name}
        onChange={(e) => onChange({ full_name: e.target.value })}
      />

      <TextField
        label="WhatsApp number"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="08012345678"
        hint="Optional, unless you want alerts on WhatsApp. Only used to send alerts you choose. Never shown to anyone."
        value={values.whatsapp_number}
        error={errors.whatsapp_number}
        onChange={(e) => onChange({ whatsapp_number: e.target.value })}
      />

      <SelectField
        label="Local Government Area (optional)"
        value={values.lga}
        onChange={(e) => onChange({ lga: e.target.value })}
      >
        <option value="">Choose your LGA</option>
        {LGAS.map((lga) => (
          <option key={lga} value={lga}>
            {lga}
          </option>
        ))}
      </SelectField>

      <SelectField
        label="Age range"
        value={values.age_range}
        error={errors.age_range}
        onChange={(e) => onChange({ age_range: e.target.value })}
      >
        <option value="">Choose your age range</option>
        {AGE_RANGES.map((age) => (
          <option key={age.value} value={age.value}>
            {age.label}
          </option>
        ))}
      </SelectField>

      <SelectField
        label="Highest education"
        value={values.education_level}
        error={errors.education_level}
        onChange={(e) => onChange({ education_level: e.target.value })}
      >
        <option value="">Choose your highest education</option>
        {EDUCATION_LEVELS.map((level) => (
          <option key={level.value} value={level.value}>
            {level.label}
          </option>
        ))}
      </SelectField>

      <fieldset className="flex flex-col gap-4 rounded-xl p-4 ring-1 ring-line">
        <legend className="px-2 font-semibold">WhatsApp alerts</legend>
        <CheckboxField
          label={WHATSAPP_OPT_IN_TEXT}
          checked={values.whatsapp_opt_in}
          // Switching WhatsApp alerts off also switches event alerts off.
          onChange={(e) =>
            onChange({
              whatsapp_opt_in: e.target.checked,
              event_alerts_opt_in: e.target.checked ? values.event_alerts_opt_in : false,
            })
          }
        />
        <CheckboxField
          label={EVENT_OPT_IN_TEXT}
          hint={values.whatsapp_opt_in ? undefined : 'Switch on WhatsApp alerts above to choose this.'}
          disabled={!values.whatsapp_opt_in}
          checked={values.whatsapp_opt_in && values.event_alerts_opt_in}
          onChange={(e) => onChange({ event_alerts_opt_in: e.target.checked })}
        />
      </fieldset>
    </>
  )
}
