"use client";

import { useTranslations } from "next-intl";

import {
  Button,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
  Switch,
  Textarea,
} from "@louez/ui";
import { PlusIcon, TrashSolidIcon } from "@louez/ui/icons";
import { FieldError } from "@louez/ui/components/field";

/** A zone as edited: its codes are one text, its fee what was typed. */
export interface DeliveryZoneDraft {
  /** Stable key of the row; the server id of a saved zone, a local one otherwise. */
  key: string;
  /** Server id of a saved zone: sent back so the zone keeps its identity. */
  id?: string;
  name: string;
  enabled: boolean;
  codes: string;
  fee: string;
}

let draftCount = 0;
export const newZoneDraft = (): DeliveryZoneDraft => ({
  key: `new-${++draftCount}`,
  name: "",
  enabled: true,
  codes: "",
  fee: "",
});

interface DeliveryZonesEditorProps {
  zones: DeliveryZoneDraft[];
  onChange: (zones: DeliveryZoneDraft[]) => void;
  currency: string;
  maxZones: number;
  /** Problems of the whole list or of one row (by key), already translated. */
  errors?: { list?: string; rows?: Record<string, string> };
  readOnly?: boolean;
}

/** The delivery zones of a store: a name, the postal codes, a flat fee, and a switch to close it. */
export const DeliveryZonesEditor = ({
  zones,
  onChange,
  currency,
  maxZones,
  errors,
  readOnly = false,
}: DeliveryZonesEditorProps) => {
  const t = useTranslations("dashboard.settings.delivery.zones");

  const update = (key: string, patch: Partial<DeliveryZoneDraft>) =>
    onChange(zones.map((zone) => (zone.key === key ? { ...zone, ...patch } : zone)));

  return (
    <div className="flex flex-col gap-l" data-testid="delivery-zones">
      <p className="text-muted-foreground text-body-m">{t("help")}</p>

      {zones.length === 0 ? (
        <p className="bg-muted text-foreground/80 corner-m px-l py-m text-body-m">{t("empty")}</p>
      ) : null}

      {zones.map((zone, index) => {
        const rowError = errors?.rows?.[zone.key];
        return (
          <div
            key={zone.key}
            data-testid="delivery-zone"
            className="edge-s corner-m flex flex-col gap-m p-l"
          >
            <div className="flex items-center justify-between gap-m">
              <span className="text-body-m font-heavy">
                {zone.name.trim() || t("untitled", { number: index + 1 })}
              </span>
              <div className="flex items-center gap-m">
                <label className="flex items-center gap-s text-body-s">
                  <Switch
                    checked={zone.enabled}
                    onCheckedChange={(enabled) => update(zone.key, { enabled })}
                    disabled={readOnly}
                    aria-label={t("enabled")}
                  />
                  {zone.enabled ? t("enabled") : t("disabled")}
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={readOnly}
                  aria-label={t("remove")}
                  onClick={() => onChange(zones.filter((other) => other.key !== zone.key))}
                >
                  <TrashSolidIcon aria-hidden="true" />
                </Button>
              </div>
            </div>

            <div className="grid gap-m sm:grid-cols-[1fr_12rem]">
              <div className="flex flex-col gap-xs">
                <span className="text-body-s font-heavy">{t("name")}</span>
                <Input
                  value={zone.name}
                  maxLength={100}
                  placeholder={t("namePlaceholder")}
                  disabled={readOnly}
                  onChange={(event) => update(zone.key, { name: event.target.value })}
                />
              </div>
              <div className="flex flex-col gap-xs">
                <span className="text-body-s font-heavy">{t("fee")}</span>
                <InputGroup>
                  <InputGroupInput
                    inputMode="decimal"
                    autoComplete="off"
                    className="tabular-nums"
                    value={zone.fee}
                    disabled={readOnly}
                    aria-label={t("fee")}
                    onChange={(event) =>
                      update(zone.key, { fee: event.target.value.replace(/[^\d.,]/g, "") })
                    }
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupText>{currency}</InputGroupText>
                  </InputGroupAddon>
                </InputGroup>
              </div>
            </div>

            <div className="flex flex-col gap-xs">
              <span className="text-body-s font-heavy">{t("codes")}</span>
              <Textarea
                value={zone.codes}
                rows={3}
                placeholder={t("codesPlaceholder")}
                disabled={readOnly}
                aria-label={t("codes")}
                onChange={(event) => update(zone.key, { codes: event.target.value })}
              />
              <p className="text-muted-foreground text-body-s">{t("codesHelp")}</p>
            </div>

            {rowError ? <FieldError>{rowError}</FieldError> : null}
          </div>
        );
      })}

      {errors?.list ? <FieldError>{errors.list}</FieldError> : null}

      {!readOnly ? (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={zones.length >= maxZones}
            onClick={() => onChange([...zones, newZoneDraft()])}
          >
            <PlusIcon aria-hidden="true" />
            {t("add")}
          </Button>
        </div>
      ) : null}
    </div>
  );
};
