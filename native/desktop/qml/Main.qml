import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import GuiHTop

ApplicationWindow {
    id: window
    width: 960
    height: 680
    minimumWidth: 320
    minimumHeight: 200
    visible: true
    title: "guiHTOP"
    color: "#060a12"
    palette.button: "#12161e"
    palette.buttonText: "#a0a2a6"
    palette.window: "#0c1220"
    palette.windowText: "#ebebec"
    palette.base: "#0d1118"
    palette.text: "#ebebec"
    palette.highlight: "#4c9aff"
    palette.highlightedText: "#060a12"

    property var hosts: []
    property var hostLabels: []
    readonly property var selected: hosts[hostPicker.currentIndex] ?? null
    property string webAddresses: ""
    readonly property string webAddress: webAddresses.split("\n", 1)[0]
    property string webError: ""
    // "blocked", "allowed", "none" or "unknown" (not Windows, web view off, or loopback only).
    property string firewallState: "unknown"
    property string firewallError: ""
    property bool firewallBusy: false
    readonly property bool firewallBlocked: !!webAddress && firewallState === "blocked"
    property bool showingMulti: false
    property Item lastEditor: null
    property bool maximizedBeforeFullScreen: false
    property string skin: "htop"
    readonly property bool vramSkin: skin === "vram"
    readonly property bool legacySkin: skin !== "htop" && !vramSkin
    readonly property var skins: [
        { key: "htop", label: "htop + btop" },
        { key: "vram", label: "htop + VRAM" },
        { key: "bars", label: "Bars" },
        { key: "gauges", label: "Gauges" },
        { key: "corvette", label: "C4 Corvette" }
    ]
    property var legacyProcessVisibility: new Map()
    property var legacyProcessSort: ({ col: null, asc: false })
    readonly property bool legacyProcessesOpen: legacyProcessVisibility.get(selected?.host) ?? false
    readonly property real lastUpdate: hosts.reduce((latest, host) => Math.max(latest, host.latest?.ts ?? 0), 0)
    readonly property bool compactToolbar: width < 490
    readonly property color chromeBackground: "#05ffffff"
    readonly property color chromeBorder: "#0fffffff"

    function setWebEnabled(enabled) {
        webError = dashboard.setWebEnabled(enabled)
        webAddresses = dashboard.webAddresses()
        checkFirewall()
    }

    function checkFirewall() {
        firewallError = ""
        if (webAddress)
            dashboard.checkFirewall()
        else
            firewallState = "unknown"
    }

    Connections {
        target: dashboard
        function onFirewallChecked(state, error) {
            window.firewallState = state
            window.firewallError = error
            window.firewallBusy = false
        }
    }

    component DashboardTab: Button {
        id: tab
        required property bool selected
        Layout.fillHeight: true
        implicitWidth: tabLabel.implicitWidth + (window.compactToolbar ? 12 : 40)
        hoverEnabled: true
        Accessible.role: Accessible.PageTab
        Accessible.selected: selected
        contentItem: Label {
            id: tabLabel
            text: tab.text.toUpperCase()
            color: tab.selected ? "#4c9aff" : tab.hovered ? "#ebffffff" : "#80ffffff"
            verticalAlignment: Text.AlignVCenter
            horizontalAlignment: Text.AlignHCenter
            font.pixelSize: 12
            font.weight: Font.Medium
            font.letterSpacing: 0.5
        }
        background: Item {
            Rectangle {
                visible: tab.selected || tab.visualFocus
                anchors.bottom: parent.bottom
                width: parent.width
                height: 2
                color: "#4c9aff"
            }
        }
    }

    Dashboard { id: dashboard }
    function refresh() {
        hosts = JSON.parse(dashboard.snapshot())
        const labels = hosts.map(host => host.host)
        if (labels.join("\n") !== hostLabels.join("\n")) {
            const previous = hostPicker.currentText
            hostLabels = labels
            if (labels.length)
                hostPicker.currentIndex = Math.max(0, labels.indexOf(previous))
        }
    }

    Component.onCompleted: {
        const savedSkin = dashboard.skinPreference()
        if (skins.some(item => item.key === savedSkin))
            skin = savedSkin
        refresh()
        webAddresses = dashboard.webAddresses()
        webError = dashboard.initialWebError()
        checkFirewall()
    }
    Timer { interval: 1000; running: true; repeat: true; onTriggered: window.refresh() }

    // The menu takes focus while open, so Edit actions act on the last focused text field instead.
    onActiveFocusItemChanged: {
        const item = activeFocusItem
        if (item && typeof item.copy === "function" && typeof item.selectAll === "function")
            lastEditor = item
    }

    menuBar: MenuBar {
        palette.mid: "#303844"
        palette.midlight: "#303844"
        palette.light: "#232b36"
        background: Rectangle { color: window.palette.button }
        delegate: MenuBarItem {
            implicitHeight: 28
            leftPadding: 8
            rightPadding: 8
        }
        Menu {
            title: qsTr("&File")
            Action { text: qsTr("&Quit"); shortcut: StandardKey.Quit; onTriggered: window.close() }
        }
        Menu {
            title: qsTr("&Edit")
            Action { text: qsTr("&Undo"); shortcut: StandardKey.Undo; onTriggered: window.lastEditor?.undo() }
            Action { text: qsTr("&Redo"); shortcut: StandardKey.Redo; onTriggered: window.lastEditor?.redo() }
            MenuSeparator {}
            Action { text: qsTr("Cu&t"); shortcut: StandardKey.Cut; onTriggered: window.lastEditor?.cut() }
            Action { text: qsTr("&Copy"); shortcut: StandardKey.Copy; onTriggered: window.lastEditor?.copy() }
            Action { text: qsTr("&Paste"); shortcut: StandardKey.Paste; onTriggered: window.lastEditor?.paste() }
            MenuSeparator {}
            Action { text: qsTr("Select &All"); shortcut: StandardKey.SelectAll; onTriggered: window.lastEditor?.selectAll() }
        }
        Menu {
            title: qsTr("&View")
            Action { text: qsTr("&Web View…"); onTriggered: webDialog.open() }
            MenuSeparator {}
            Action {
                text: qsTr("Toggle &Full Screen")
                shortcut: "F11"
                onTriggered: {
                    if (window.visibility !== Window.FullScreen) {
                        window.maximizedBeforeFullScreen = window.visibility === Window.Maximized
                        window.showFullScreen()
                    } else if (window.maximizedBeforeFullScreen) {
                        window.showMaximized()
                    } else {
                        window.showNormal()
                    }
                }
            }
        }
        Menu {
            title: qsTr("&Window")
            Action { text: qsTr("&Minimize"); onTriggered: window.showMinimized() }
            Action {
                text: window.visibility === Window.Maximized ? qsTr("&Restore") : qsTr("Ma&ximize")
                enabled: window.visibility !== Window.FullScreen
                onTriggered: {
                    if (window.visibility === Window.Maximized)
                        window.showNormal()
                    else
                        window.showMaximized()
                }
            }
            MenuSeparator {}
            Action { text: qsTr("&Close"); shortcut: StandardKey.Close; onTriggered: window.close() }
        }
    }

    header: Rectangle {
        height: 41
        color: window.chromeBackground
        Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: window.chromeBorder }
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: 14
            anchors.rightMargin: 14
            spacing: 0

            DashboardTab {
                text: "Single"
                selected: !window.showingMulti
                onClicked: window.showingMulti = false
            }
            DashboardTab {
                text: "Multi"
                selected: window.showingMulti
                onClicked: window.showingMulti = true
            }
            Item { Layout.preferredWidth: window.compactToolbar ? 4 : 16 }
            ComboBox {
                id: skinPicker
                Accessible.name: "Dashboard skin"
                textRole: "label"
                valueRole: "key"
                model: window.skins
                currentIndex: window.skins.findIndex(item => item.key === window.skin)
                onActivated: {
                    window.skin = currentValue
                    dashboard.saveSkinPreference(window.skin)
                }
                implicitWidth: window.compactToolbar ? 101 : 109
                leftPadding: 8
                rightPadding: 24
                Layout.fillHeight: true
                font.pixelSize: 10
                font.weight: Font.Medium
                font.letterSpacing: 0.4
                contentItem: Label {
                    text: skinPicker.displayText.toUpperCase()
                    verticalAlignment: Text.AlignVCenter
                    font: skinPicker.font
                    color: skinPicker.hovered || skinPicker.visualFocus ? "#ebffffff" : "#80ffffff"
                }
                indicator: Chevron {
                    anchors.right: parent.right
                    anchors.rightMargin: 10
                    anchors.verticalCenter: parent.verticalCenter
                    color: skinPicker.hovered || skinPicker.visualFocus ? "#ebffffff" : "#80ffffff"
                }
                background: Rectangle {
                    color: "#09ffffff"
                    border.color: skinPicker.hovered || skinPicker.visualFocus ? "#2effffff" : window.chromeBorder
                    radius: 4
                }
            }
            Item { Layout.preferredWidth: 8 }
            Button {
                id: manageHostsButton
                text: qsTr("Manage Hosts")
                leftPadding: window.compactToolbar ? 6 : 14
                rightPadding: leftPadding
                Layout.fillHeight: true
                font.pixelSize: 11
                font.weight: Font.Medium
                onClicked: manageHosts.open()
                contentItem: Label {
                    text: manageHostsButton.text
                    verticalAlignment: Text.AlignVCenter
                    font: manageHostsButton.font
                    color: manageHostsButton.hovered || manageHostsButton.visualFocus ? "#4c9aff" : "#80ffffff"
                }
                background: Item {}
            }
            Item { Layout.preferredWidth: 8; visible: webIndicator.visible }
            Button {
                id: webIndicator
                readonly property color statusColor: window.webError ? "#ff4757"
                    : window.firewallBlocked ? "#ffa502" : "#00d4aa"
                visible: !window.compactToolbar && (!!window.webAddress || !!window.webError)
                text: window.webError ? "WEB · not running"
                    : window.firewallBlocked ? "WEB · blocked by firewall"
                    : "WEB · " + window.webAddress.replace(/^http:\/\//, "")
                Layout.minimumWidth: 0
                Layout.maximumWidth: 260
                leftPadding: 12
                rightPadding: 12
                topPadding: 7
                bottomPadding: 7
                font.family: Theme.mono
                font.pixelSize: 11
                font.weight: Font.DemiBold
                font.letterSpacing: 0.4
                onClicked: webDialog.open()
                contentItem: Label {
                    text: webIndicator.text
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    color: webIndicator.statusColor
                    font: webIndicator.font
                    verticalAlignment: Text.AlignVCenter
                }
                background: Rectangle {
                    color: Qt.alpha(webIndicator.statusColor, 0.08)
                    border.color: Qt.alpha(webIndicator.statusColor, 0.45)
                    radius: 6
                }
            }
            Item { Layout.fillWidth: true }
        }
    }

    footer: Rectangle {
        height: 26
        color: window.chromeBackground
        Rectangle { width: parent.width; height: 1; color: window.chromeBorder }
        Label {
            anchors.fill: parent
            leftPadding: 14
            verticalAlignment: Text.AlignVCenter
            text: window.lastUpdate
                ? "Last update: " + new Date(window.lastUpdate).toLocaleTimeString()
                : "Waiting for data..."
            color: "#40ffffff"
            font.pixelSize: 10
        }
    }

    ManageHosts {
        id: manageHosts
        anchors.centerIn: Overlay.overlay
        width: Math.min(466, window.width - 28)
        height: Math.min(implicitHeight, window.height - 28)
        backend: dashboard
        hosts: window.hosts
        labels: window.hostLabels
        onRosterChanged: window.refresh()
    }

    Dialog {
        id: webDialog
        anchors.centerIn: Overlay.overlay
        width: Math.min(360, window.width - 28)
        modal: true
        title: qsTr("Web view")
        standardButtons: Dialog.Close
        onAboutToShow: {
            window.webAddresses = dashboard.webAddresses()
            if (!window.firewallBusy)
                window.checkFirewall()
        }
        contentItem: ColumnLayout {
            spacing: 10
            Label {
                Layout.fillWidth: true
                wrapMode: Text.WordWrap
                textFormat: Text.PlainText
                text: window.webError || (window.webAddress
                    ? qsTr("Open one of these addresses in a browser to view guiHTOP:")
                    : qsTr("The web view is off."))
                color: window.webError ? "#ff4757" : "#a0a2a6"
            }
            ScrollView {
                Layout.fillWidth: true
                Layout.preferredHeight: Math.min(addressList.implicitHeight,
                    Math.max(42, window.height - 220), 180)
                visible: !!window.webAddress
                contentWidth: availableWidth
                clip: true
                ScrollBar.horizontal.policy: ScrollBar.AlwaysOff
                TextArea {
                    id: addressList
                    text: window.webAddresses
                    textFormat: TextEdit.PlainText
                    readOnly: true
                    selectByMouse: true
                    wrapMode: TextEdit.Wrap
                    padding: 0
                    background: null
                    color: "#ebebec"
                    font.family: Theme.mono
                }
            }
            Label {
                Layout.fillWidth: true
                visible: !!window.webAddress
                wrapMode: Text.WordWrap
                color: "#a0a2a6"
                text: qsTr("View only. Process rows show program names without command-line arguments.")
            }
            Label {
                Layout.fillWidth: true
                visible: window.firewallBlocked || !!window.firewallError
                wrapMode: Text.WordWrap
                textFormat: Text.PlainText
                color: "#ffa502"
                text: window.firewallError || qsTr("Windows Firewall blocks other devices from reaching "
                    + "this address. This usually happens after its prompt was closed without allowing "
                    + "guiHTOP. Allowing it adds one rule for this port on private and domain networks "
                    + "(never public), and needs administrator approval.")
            }
            Button {
                visible: window.firewallBlocked
                enabled: !window.firewallBusy
                text: window.firewallBusy ? qsTr("Waiting for approval…") : qsTr("Allow Through Firewall")
                onClicked: {
                    window.firewallBusy = true
                    window.firewallError = ""
                    dashboard.allowFirewall()
                }
            }
            Button {
                text: window.webAddress ? qsTr("Disable Web View") : qsTr("Enable Web View")
                onClicked: window.setWebEnabled(!window.webAddress)
            }
        }
    }

    ScrollView {
        id: view
        anchors.fill: parent
        contentWidth: Math.max(0, width - (window.showingMulti || window.legacySkin ? 0 : 6))
        contentHeight: layout.implicitHeight + 50
        clip: true
        ScrollBar.horizontal.policy: ScrollBar.AlwaysOff
        ColumnLayout {
            id: layout
            x: 14
            y: 14
            width: view.contentWidth - 28
            spacing: 14
            ComboBox {
                id: hostPicker
                visible: !window.showingMulti
                Accessible.name: "Monitored host"
                model: window.hostLabels
                Layout.fillWidth: window.skin === "corvette"
                Layout.maximumWidth: layout.width
                implicitWidth: Math.max(79, window.hostLabels.reduce((widest, label) =>
                    Math.max(widest, hostFont.advanceWidth(label)), 0) + leftPadding + rightPadding)
                implicitHeight: 32
                leftPadding: 14
                rightPadding: 24
                font.pixelSize: 12
                FontMetrics { id: hostFont; font: hostPicker.font }
                contentItem: Label {
                    text: hostPicker.displayText
                    verticalAlignment: Text.AlignVCenter
                    elide: Text.ElideRight
                    textFormat: Text.PlainText
                    font: hostPicker.font
                    color: "#ebebec"
                }
                indicator: Chevron {
                    anchors.right: parent.right
                    anchors.rightMargin: 10
                    anchors.verticalCenter: parent.verticalCenter
                    color: "#ebebec"
                }
                background: Rectangle {
                    color: "#09ffffff"
                    border.color: hostPicker.hovered || hostPicker.visualFocus ? "#2effffff" : window.chromeBorder
                    radius: 6
                }
            }
            SingleDashboard {
                Layout.fillWidth: true
                visible: !window.legacySkin && !window.showingMulti && !!window.selected?.latest?.ok
                entry: window.selected
                showHolders: window.vramSkin
                actionController: dashboard
            }
            Label {
                visible: !window.showingMulti && !window.selected?.latest?.ok
                    && (!window.legacySkin || !window.selected?.latest)
                Layout.fillWidth: true
                topPadding: window.legacySkin ? 8 : 0
                bottomPadding: topPadding
                text: !window.selected?.latest ? "Waiting for data..."
                    : window.selected.host + ": " + (window.selected.latest.error || "Unknown error")
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
                color: window.legacySkin ? "#40ffffff" : "#909297"
                font.pixelSize: 12
            }
            MultiDashboard {
                visible: window.showingMulti && !window.legacySkin
                Layout.fillWidth: true
                labels: window.hostLabels
                hosts: window.hosts
                showHolders: window.vramSkin
                onPicked: (hostIndex) => {
                    hostPicker.currentIndex = hostIndex
                    window.showingMulti = false
                }
            }
            LegacyCard {
                active: window.legacySkin && !window.showingMulti && !!window.selected?.latest
                visible: active
                Layout.fillWidth: true
                skin: window.skin
                payload: window.selected?.latest
                viewportHeight: window.height - window.menuBar.height
            }
            Button {
                id: legacyProcessToggle
                visible: window.legacySkin && !window.showingMulti && !!window.selected?.latest?.ok
                Layout.fillWidth: window.skin === "corvette"
                text: window.legacyProcessesOpen ? "Hide Processes" : "Show Processes"
                horizontalPadding: 14
                verticalPadding: 6
                font.pixelSize: 11
                font.weight: Font.Medium
                onClicked: {
                    const visibility = new Map(window.legacyProcessVisibility)
                    visibility.set(window.selected.host, !window.legacyProcessesOpen)
                    window.legacyProcessVisibility = visibility
                }
                contentItem: Label {
                    text: legacyProcessToggle.text
                    font: legacyProcessToggle.font
                    horizontalAlignment: Text.AlignHCenter
                    color: legacyProcessToggle.hovered || legacyProcessToggle.visualFocus ? "#ebffffff" : "#80ffffff"
                }
                background: Rectangle {
                    color: "#09ffffff"
                    border.color: legacyProcessToggle.hovered || legacyProcessToggle.visualFocus ? "#2effffff" : window.chromeBorder
                    radius: 6
                }
            }
            Loader {
                visible: active
                active: legacyProcessToggle.visible && window.legacyProcessesOpen
                Layout.fillWidth: true
                Layout.topMargin: -4
                Layout.preferredHeight: window.skin === "corvette"
                    ? Math.min(item?.implicitHeight ?? 0, (window.height - window.menuBar.height) * 0.45)
                    : -1
                sourceComponent: LegacyProcessTable {
                    processes: window.selected?.latest?.processes
                    sort: window.legacyProcessSort
                    onColumnPicked: column => {
                        window.legacyProcessSort = { col: column,
                            asc: window.legacyProcessSort.col === column && !window.legacyProcessSort.asc }
                    }
                }
            }
            LegacyMulti {
                visible: window.legacySkin && window.showingMulti
                Layout.fillWidth: true
                skin: window.skin
                viewportHeight: window.height - window.menuBar.height
                labels: window.hostLabels
                hosts: window.hosts
            }
        }
    }
}
