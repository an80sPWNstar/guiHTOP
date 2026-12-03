import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import GuiHTop

Dialog {
    id: dialog
    required property Dashboard backend
    required property var hosts
    required property var labels
    property bool adding: false
    property string pending: ""
    property string error: ""
    readonly property string savedHostsError: backend.savedHostsError()
    property string fingerprint: ""
    property string reconnecting: ""
    signal rosterChanged()

    title: qsTr("Manage Hosts")
    modal: true
    padding: 22
    closePolicy: pending ? Popup.NoAutoClose : Popup.CloseOnEscape | Popup.CloseOnPressOutside
    Overlay.modal: Rectangle { color: "#a6000000" }
    background: Rectangle {
        color: "#0c1220"
        border.color: "#303844"
        radius: 8
    }
    header: Label {
        leftPadding: 22
        topPadding: 22
        bottomPadding: 8
        text: dialog.title
        color: "#ebebec"
        font.pixelSize: 14
        font.weight: Font.DemiBold
    }

    function resetForm() {
        hostField.text = ""
        userField.text = ""
        portField.text = "22"
        labelField.text = ""
        passwordField.text = ""
        error = ""
        fingerprint = ""
    }

    onOpened: {
        adding = false
        reconnecting = ""
        resetForm()
    }
    onClosed: {
        reconnecting = ""
        resetForm()
    }

    component ActionButton: Button {
        id: button
        property bool primary: false
        padding: 7
        leftPadding: 11
        rightPadding: 11
        font.pixelSize: 11
        font.weight: primary ? Font.DemiBold : Font.Medium
        contentItem: Label {
            text: button.text
            font: button.font
            color: button.primary ? "#060a12" : "#a0a2a6"
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
        }
        background: Rectangle {
            radius: 4
            color: button.primary ? "#4c9aff" : "#12161e"
            opacity: !button.enabled ? 0.45 : button.hovered ? 0.85 : 1
            border.color: button.visualFocus ? "#ebebec" : "#303844"
        }
    }

    component HostField: ColumnLayout {
        id: field
        property string caption
        property alias placeholder: input.placeholderText
        property alias text: input.text
        property alias validator: input.validator
        property alias echoMode: input.echoMode
        signal submitted()
        function focusInput() { input.forceActiveFocus() }
        Layout.fillWidth: true
        spacing: 5
        Label {
            text: field.caption.toUpperCase()
            font.pixelSize: 11
            font.letterSpacing: 0.4
            color: "#a0a2a6"
        }
        TextField {
            id: input
            Accessible.name: field.caption
            Layout.fillWidth: true
            padding: 8
            leftPadding: 11
            font.pixelSize: 13
            placeholderTextColor: "#80ffffff"
            onAccepted: field.submitted()
            background: Rectangle {
                color: "#0affffff"
                border.color: input.activeFocus ? "#4c9aff" : "#303844"
                radius: 4
            }
        }
    }

    function submit(accepted) {
        if (pending || (fingerprint && !accepted))
            return
        error = ""
        pending = "add"
        backend.addHost(hostField.text, userField.text, portField.text, labelField.text,
                        accepted ? fingerprint : "", passwordField.text)
    }

    Connections {
        target: dialog.backend
        function onHostChangeFinished(message, fingerprint) {
            if (!message && !fingerprint) {
                if (dialog.pending === "add") {
                    dialog.adding = false
                    dialog.resetForm()
                }
                if (dialog.pending === "password")
                    dialog.reconnecting = ""
                dialog.rosterChanged()
            }
            dialog.error = message
            dialog.fingerprint = fingerprint
            dialog.pending = ""
        }
    }

    contentItem: ScrollView {
        contentWidth: availableWidth
        implicitHeight: Math.min(body.implicitHeight, 540)
        clip: true
        ScrollBar.horizontal.policy: ScrollBar.AlwaysOff

        ColumnLayout {
            id: body
            width: parent.width
            spacing: 9
            Label {
                visible: dialog.hosts.length === 0
                text: qsTr("No hosts configured")
                color: "#80ffffff"
                font.pixelSize: 12
            }
            Repeater {
                model: dialog.labels
                delegate: ColumnLayout {
                    id: row
                    required property string modelData
                    readonly property var entry: dialog.hosts.find(host => host.host === modelData)
                    readonly property var latest: entry?.latest
                    readonly property bool needsPassword: !!entry?.managed && !!entry?.remote
                        && !!latest && !latest.ok && (latest.error ?? "").startsWith("SSH authentication failed")
                    property bool passwordDismissed: false
                    onNeedsPasswordChanged: passwordDismissed = false
                    function submitPassword() {
                        if (dialog.pending)
                            return
                        dialog.reconnecting = row.modelData
                        dialog.error = ""
                        dialog.pending = "password"
                        dialog.backend.updateHostPassword(row.modelData, reconnectPassword.text)
                        reconnectPassword.text = ""
                    }
                    Layout.fillWidth: true
                    spacing: 6
                    RowLayout {
                        spacing: 8
                        Layout.fillWidth: true
                        Label {
                            Layout.maximumWidth: row.width * 0.65
                            text: row.modelData
                            textFormat: Text.PlainText
                            elide: Text.ElideRight
                            font.pixelSize: 13
                            font.weight: Font.DemiBold
                            color: "#ebebec"
                        }
                        Label {
                            text: row.latest ? row.latest.ok ? qsTr("Connected")
                                : row.needsPassword ? qsTr("Needs password") : qsTr("Error") : qsTr("Waiting…")
                            color: row.latest ? row.latest.ok ? "#00d4aa" : "#ff4757" : "#80ffffff"
                            font.pixelSize: 10
                        }
                    }
                    Label {
                        visible: !!row.latest && !row.latest.ok && !row.needsPassword
                        Layout.fillWidth: true
                        text: row.latest?.error ?? ""
                        textFormat: Text.PlainText
                        wrapMode: Text.Wrap
                        color: "#ff4757"
                        font.pixelSize: 10
                    }
                    RowLayout {
                        spacing: 6
                        ActionButton {
                            text: qsTr("Reconnect")
                            enabled: !dialog.pending
                            onClicked: {
                                dialog.error = ""
                                if (row.entry?.managed && row.entry?.remote) {
                                    if (passwordForm.visible) {
                                        row.passwordDismissed = true
                                        dialog.reconnecting = ""
                                    } else {
                                        dialog.reconnecting = row.modelData
                                        reconnectPassword.focusInput()
                                    }
                                    return
                                }
                                dialog.pending = "reconnect"
                                dialog.backend.reconnectHost(row.modelData)
                            }
                        }
                        ActionButton {
                            text: qsTr("Remove")
                            visible: row.entry?.managed ?? false
                            enabled: !dialog.pending && !dialog.savedHostsError
                            onClicked: {
                                dialog.error = ""
                                dialog.pending = "remove"
                                dialog.backend.removeHost(row.modelData)
                            }
                        }
                    }
                    RowLayout {
                        id: passwordForm
                        visible: dialog.reconnecting === row.modelData
                            || (row.needsPassword && !row.passwordDismissed && !dialog.reconnecting)
                        enabled: !dialog.pending
                        Layout.fillWidth: true
                        onVisibleChanged: if (!visible) reconnectPassword.text = ""
                        Connections {
                            target: dialog
                            function onClosed() {
                                reconnectPassword.text = ""
                                row.passwordDismissed = false
                            }
                        }
                        HostField {
                            id: reconnectPassword
                            caption: qsTr("Password")
                            placeholder: qsTr("Leave blank to retry")
                            echoMode: TextInput.Password
                            onSubmitted: row.submitPassword()
                        }
                        ActionButton {
                            text: qsTr("Connect")
                            onClicked: row.submitPassword()
                        }
                    }
                    Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: "#303844" }
                }
            }
            ActionButton {
                Layout.fillWidth: true
                text: dialog.adding ? qsTr("Cancel") : qsTr("+ Add Host")
                primary: true
                enabled: !dialog.pending && !dialog.savedHostsError
                onClicked: {
                    dialog.adding = !dialog.adding
                    dialog.resetForm()
                    if (dialog.adding)
                        hostField.focusInput()
                }
            }
            ColumnLayout {
                visible: dialog.adding
                enabled: !dialog.pending
                Layout.fillWidth: true
                spacing: 9
                HostField {
                    id: hostField
                    caption: qsTr("Hostname / IP")
                    placeholder: "192.168.1.100"
                    onTextChanged: dialog.fingerprint = ""
                    onSubmitted: dialog.submit(false)
                }
                HostField {
                    id: userField
                    caption: qsTr("Username")
                    placeholder: qsTr("user")
                    onTextChanged: dialog.fingerprint = ""
                    onSubmitted: dialog.submit(false)
                }
                HostField {
                    id: portField
                    caption: qsTr("Port")
                    validator: IntValidator { bottom: 1; top: 65535 }
                    onTextChanged: dialog.fingerprint = ""
                    onSubmitted: dialog.submit(false)
                }
                HostField {
                    id: labelField
                    caption: qsTr("Label (optional)")
                    placeholder: qsTr("auto from hostname")
                    onTextChanged: dialog.fingerprint = ""
                    onSubmitted: dialog.submit(false)
                }
                HostField {
                    id: passwordField
                    caption: qsTr("Password")
                    placeholder: qsTr("Leave blank to use a key or SSH agent")
                    echoMode: TextInput.Password
                    onSubmitted: dialog.submit(false)
                }
            }
            Label {
                visible: !!(dialog.savedHostsError || dialog.error)
                Layout.fillWidth: true
                text: dialog.savedHostsError || dialog.error
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
                color: "#ff4757"
                font.pixelSize: 11
            }
            Pane {
                Layout.fillWidth: true
                visible: dialog.adding && !!dialog.fingerprint
                padding: 12
                background: Rectangle {
                    color: "#0fffc857"
                    border.color: "#2effc857"
                    radius: 4
                }
                contentItem: ColumnLayout {
                    spacing: 8
                    Label {
                        text: qsTr("UNKNOWN HOST KEY")
                        color: "#ffc857"
                        font.pixelSize: 11
                        font.weight: Font.DemiBold
                    }
                    Label {
                        Layout.fillWidth: true
                        text: dialog.fingerprint
                        textFormat: Text.PlainText
                        wrapMode: Text.WrapAnywhere
                        font.family: "monospace"
                        font.pixelSize: 11
                    }
                    Label {
                        Layout.fillWidth: true
                        text: qsTr("Verify this fingerprint matches the remote host before accepting.")
                        wrapMode: Text.WordWrap
                        color: "#a0a2a6"
                        font.pixelSize: 10
                    }
                }
            }
            ActionButton {
                visible: dialog.adding
                Layout.alignment: Qt.AlignRight
                enabled: !dialog.pending
                primary: true
                text: dialog.pending === "add" ? qsTr("Connecting…")
                      : dialog.fingerprint ? qsTr("Accept & Add") : qsTr("Add")
                onClicked: dialog.submit(!!dialog.fingerprint)
            }
        }
    }
    footer: Item {
        implicitHeight: closeButton.implicitHeight + 34
        ActionButton {
            id: closeButton
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            anchors.rightMargin: 22
            anchors.bottomMargin: 22
            text: qsTr("Close")
            enabled: !dialog.pending
            onClicked: dialog.close()
        }
    }
}
