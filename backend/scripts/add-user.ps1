<#
.SYNOPSIS
  Invite a team member to ACoRN (admin-created Cognito accounts only).

.DESCRIPTION
  Creates the user in the ACoRN Cognito user pool with their email and full name.
  Cognito emails them a temporary password; they choose a new password at first
  sign-in. The full name is what appears as "Uploaded by" on their recordings.

.EXAMPLE
  ./scripts/add-user.ps1 -Email jenny@example.org -Name "Jenny Doe"

.EXAMPLE
  # Re-send the invitation (e.g. the temporary password expired)
  ./scripts/add-user.ps1 -Email jenny@example.org -Resend

.EXAMPLE
  # List current users
  ./scripts/add-user.ps1 -List
#>
[CmdletBinding(DefaultParameterSetName = 'Add')]
param(
  [Parameter(ParameterSetName = 'Add', Mandatory = $true)]
  [Parameter(ParameterSetName = 'Resend', Mandatory = $true)]
  [string]$Email,

  [Parameter(ParameterSetName = 'Add', Mandatory = $true)]
  [string]$Name,

  [Parameter(ParameterSetName = 'Resend', Mandatory = $true)]
  [switch]$Resend,

  [Parameter(ParameterSetName = 'List', Mandatory = $true)]
  [switch]$List,

  [string]$StackName = 'AcornCoreStack',
  [string]$Region = 'us-east-1'
)

$ErrorActionPreference = 'Stop'

$poolId = aws cloudformation describe-stacks --stack-name $StackName --region $Region `
  --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text
if (-not $poolId -or $poolId -eq 'None') { throw "Could not find UserPoolId output on stack $StackName" }

if ($List) {
  aws cognito-idp list-users --user-pool-id $poolId --region $Region `
    --query "Users[].{Email: Attributes[?Name=='email']|[0].Value, Name: Attributes[?Name=='name']|[0].Value, Status: UserStatus, Enabled: Enabled}" `
    --output table
  return
}

$Email = $Email.Trim().ToLower()

if ($Resend) {
  aws cognito-idp admin-create-user --user-pool-id $poolId --region $Region `
    --username $Email --message-action RESEND --desired-delivery-mediums EMAIL | Out-Null
  Write-Host "Invitation re-sent to $Email"
  return
}

aws cognito-idp admin-create-user --user-pool-id $poolId --region $Region `
  --username $Email `
  --user-attributes Name=email,Value=$Email Name=email_verified,Value=true "Name=name,Value=$($Name.Trim())" `
  --desired-delivery-mediums EMAIL | Out-Null

Write-Host "Invited $($Name.Trim()) <$Email>. Cognito has emailed a temporary password (valid 7 days)."
